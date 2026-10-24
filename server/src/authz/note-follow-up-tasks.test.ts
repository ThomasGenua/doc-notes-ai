import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * Creating follow-up tasks from a note, under the caller's own RLS.
 *
 * These run against real Postgres as the non-BYPASSRLS API role, because every
 * claim here is about what the database refuses. Asserting the same things
 * against a mock would prove the test's idea of the rules rather than the
 * rules.
 *
 * The four that matter most: a task cannot be filed against a patient the note
 * does not belong to, another clinician's note is invisible rather than
 * forbidden, a selection reviewed against text that has since changed is
 * refused whole, and a retried request does not create the work twice.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.DATABASE_ADMIN_URL);

/** A task cannot be created in the past, so the dates here move with the clock. */
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const PROPOSED_DUE = inDays(20);
const OTHER_DUE = inDays(30);

describe('note follow-up tasks', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const physicianId = randomUUID();
  const otherPhysicianId = randomUUID();
  const patientId = randomUUID();
  const otherPatientId = randomUUID();
  const actor = { userId: physicianId, email: 'followup@test.local' };
  const otherActor = { userId: otherPhysicianId, email: 'other-followup@test.local' };

  /** What create_note_follow_up_tasks returns. */
  interface CreateResult {
    created: Array<{ id: string; title: string; fingerprint: string; due_date: string | null }>;
    already_existed: string[];
    note_version: number;
    idempotent: boolean;
  }

  /** One row of note_follow_up_tasks. */
  interface ListedTask {
    id: string;
    title: string;
    description: string | null;
    task_type: string;
    priority: string;
    status: string;
    due_date: string | null;
    source_note_version: number | null;
    source_quote: string | null;
    proposal_fingerprint: string | null;
    source_changed: boolean;
    source_reconciled_at: string | null;
    created_at: string;
  }

  /** A fresh draft note owned by `physicianId`, at version 1. */
  async function newNote(text = 'PLAN: I will refer him to cardiology.') {
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ id: string; version: number }>(
        `INSERT INTO public.patient_notes (physician_id, patient_id, patient_name, notes, status)
         VALUES ($1, $2, 'Follow Up', $3, 'soap_pending')
         RETURNING id, version`,
        [physicianId, patientId, text],
      ),
    );
    return rows[0]!;
  }

  function proposal(overrides: Record<string, unknown> = {}) {
    return {
      title: 'Refer to cardiology',
      description: 'From the documented plan.',
      task_type: 'referral',
      priority: 'medium',
      due_date: PROPOSED_DUE,
      source_quote: 'I will refer him to cardiology',
      fingerprint: 'i will refer him to cardiology refer to cardiology',
      ...overrides,
    };
  }

  async function create(
    noteId: string,
    version: number | null,
    tasks: unknown[],
    key: string | null = null,
    who = actor,
  ) {
    const { rows } = await db.withActor(who, (tx) =>
      tx.query<{ result: CreateResult }>(
        `SELECT public.create_note_follow_up_tasks($1, $2, $3::jsonb, $4) AS result`,
        [noteId, version, JSON.stringify(tasks), key],
      ),
    );
    return rows[0]!.result;
  }

  /** The note's tasks, as the /rpc route reads them: one jsonb array. */
  async function listFor(noteId: string, who = actor) {
    const { rows } = await db.withActor(who, (tx) =>
      tx.query<{ result: ListedTask[] }>(
        `SELECT public.note_follow_up_tasks($1) AS result`,
        [noteId],
      ),
    );
    return rows[0]!.result;
  }

  before(async () => {
    db = await import('../db.js');
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $2, now()), ($3, $4, now())`,
        [physicianId, actor.email, otherPhysicianId, otherActor.email],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Follow', 'Up'), ($3, $4, 'Other', 'Chart')`,
        [patientId, physicianId, otherPatientId, otherPhysicianId],
      );
    });
  });

  after(async () => {
    await db.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.tasks WHERE physician_id = ANY($1::uuid[])`, [
        [physicianId, otherPhysicianId],
      ]);
      await tx.query(`DELETE FROM public.note_revisions WHERE physician_id = ANY($1::uuid[])`, [
        [physicianId, otherPhysicianId],
      ]);
      await tx.query(`DELETE FROM public.patient_notes WHERE physician_id = ANY($1::uuid[])`, [
        [physicianId, otherPhysicianId],
      ]);
      await tx.query(`DELETE FROM public.command_idempotency WHERE physician_id = ANY($1::uuid[])`, [
        [physicianId, otherPhysicianId],
      ]);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = ANY($1::uuid[])`, [
        [physicianId, otherPhysicianId],
      ]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1::uuid[])`, [
        [physicianId, otherPhysicianId],
      ]);
    });
    await db.pool.end();
    if (db.adminPool !== db.pool) await db.adminPool.end();
  });

  it('files the task against the note’s patient, ignoring what the client claims', async () => {
    // The defect this closes. The old dialog inserted patient_id straight from
    // the browser, so the only thing keeping a follow-up on the right chart was
    // the client sending the right value.
    const note = await newNote();
    const result = await create(note.id, note.version, [
      proposal({ patient_id: otherPatientId, physician_id: otherPhysicianId }),
    ]);

    assert.equal(result.created.length, 1);
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ patient_id: string; physician_id: string; source_note_id: string; source_note_version: number }>(
        `SELECT patient_id, physician_id, source_note_id, source_note_version
           FROM public.tasks WHERE id = $1`,
        [result.created[0]!.id],
      ),
    );
    assert.equal(rows[0]?.patient_id, patientId);
    assert.equal(rows[0]?.physician_id, physicianId);
    assert.equal(rows[0]?.source_note_id, note.id);
    assert.equal(rows[0]?.source_note_version, 1);
  });

  it('stores the provenance structurally rather than in the description', async () => {
    // "Ref: Note ID <uuid>" appended to free text is not a relationship:
    // nothing can join on it and a clinician editing the description destroys
    // it.
    const note = await newNote();
    const result = await create(note.id, note.version, [proposal({ fingerprint: 'structural-1' })]);
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ description: string; source_quote: string; origin: string }>(
        `SELECT description, source_quote, origin FROM public.tasks WHERE id = $1`,
        [result.created[0]!.id],
      ),
    );
    assert.equal(rows[0]?.origin, 'note-review');
    assert.equal(rows[0]?.source_quote, 'I will refer him to cardiology');
    assert.doesNotMatch(rows[0]?.description ?? '', /Note ID/i);
  });

  it('keeps a due date on the day it was set', async () => {
    // A `date` column written from a 'YYYY-MM-DD' string. Anything that casts
    // it through timestamptz on the way in lands a day early west of
    // Greenwich, which is all of Canada.
    const note = await newNote();
    const result = await create(note.id, note.version, [
      proposal({ due_date: PROPOSED_DUE, fingerprint: 'date-1' }),
    ]);
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ due: string }>(
        `SELECT to_char(due_date, 'YYYY-MM-DD') AS due FROM public.tasks WHERE id = $1`,
        [result.created[0]!.id],
      ),
    );
    assert.equal(rows[0]?.due, PROPOSED_DUE);
  });

  it('accepts a task with no due date rather than inventing one', async () => {
    const note = await newNote();
    const result = await create(note.id, note.version, [
      proposal({ due_date: '', fingerprint: 'no-date-1' }),
    ]);
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ due_date: string | null }>(`SELECT due_date FROM public.tasks WHERE id = $1`, [
        result.created[0]!.id,
      ]),
    );
    assert.equal(rows[0]?.due_date, null);
  });

  it('refuses the whole selection when the note changed during review', async () => {
    // Partial application is the worst outcome: some tasks created from text
    // that no longer exists, and no record of which.
    const note = await newNote();
    await db.withActor(actor, (tx) =>
      tx.query(`UPDATE public.patient_notes SET notes = 'PLAN: rewritten entirely.' WHERE id = $1`, [
        note.id,
      ]),
    );

    await assert.rejects(
      create(note.id, note.version, [proposal({ fingerprint: 'stale-1' }), proposal({ fingerprint: 'stale-2' })]),
      (error: { code?: string; message?: string }) =>
        error.code === '40001' && /note changed during review/.test(error.message ?? ''),
    );

    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ count: string }>(`SELECT count(*) FROM public.tasks WHERE source_note_id = $1`, [
        note.id,
      ]),
    );
    assert.equal(rows[0]?.count, '0', 'a refused selection must create nothing at all');
  });

  it('creates every selected task or none of them', async () => {
    // One bad row rolls the whole call back. A clinician who selected six and
    // got four, with no way to tell which two, is worse off than one who got
    // an error.
    const note = await newNote();
    await assert.rejects(
      create(note.id, note.version, [
        proposal({ fingerprint: 'atomic-1' }),
        proposal({ title: '   ', fingerprint: 'atomic-2' }),
      ]),
      (error: { code?: string }) => error.code === '22023',
    );
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ count: string }>(`SELECT count(*) FROM public.tasks WHERE source_note_id = $1`, [
        note.id,
      ]),
    );
    assert.equal(rows[0]?.count, '0');
  });

  it('replays a retried request instead of creating the work twice', async () => {
    // The timeout case. The client cannot tell whether the first attempt
    // landed; without the receipt the honest response to that is to try again,
    // and the clinic gets two referrals.
    const note = await newNote();
    const key = `retry-${randomUUID()}`;
    const first = await create(note.id, note.version, [proposal({ fingerprint: 'retry-1' })], key);
    const second = await create(note.id, note.version, [proposal({ fingerprint: 'retry-1' })], key);

    assert.equal(first.created.length, 1);
    assert.deepEqual(second.created, first.created, 'a replay returns the original result');

    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ count: string }>(`SELECT count(*) FROM public.tasks WHERE source_note_id = $1`, [
        note.id,
      ]),
    );
    assert.equal(rows[0]?.count, '1');
  });

  it('refuses a duplicate from a second extraction, and says which', async () => {
    // A different idempotency key — a genuinely separate attempt, such as
    // re-opening the dialog and extracting again — still must not duplicate
    // the task, and the clinician has to be told rather than left to compare
    // two lists.
    const note = await newNote();
    await create(note.id, note.version, [proposal({ fingerprint: 'dup-1' })], `a-${randomUUID()}`);
    const again = await create(
      note.id,
      note.version,
      [proposal({ fingerprint: 'dup-1' }), proposal({ title: 'Book bloods', fingerprint: 'dup-2' })],
      `b-${randomUUID()}`,
    );

    assert.equal(again.created.length, 1, 'only the new one is created');
    assert.deepEqual(again.already_existed, ['dup-1']);
  });

  it('does not merge two distinct actions that read alike', async () => {
    // The rule that outranks deduplication. Two referrals to different
    // services are two referrals, and losing one is clinical.
    const note = await newNote();
    const result = await create(note.id, note.version, [
      proposal({ title: 'Refer to cardiology', fingerprint: 'refer to cardiology' }),
      proposal({ title: 'Refer to respirology', fingerprint: 'refer to respirology' }),
    ]);
    assert.equal(result.created.length, 2);
  });

  it('cannot create tasks from another clinician’s note', async () => {
    // Not "forbidden" — invisible. Telling a caller that a note exists but is
    // not theirs is itself a disclosure.
    const note = await newNote();
    await assert.rejects(
      create(note.id, note.version, [proposal({ fingerprint: 'cross-1' })], null, otherActor),
      (error: { code?: string; message?: string }) =>
        error.code === '42501' && /note not found/.test(error.message ?? ''),
    );
  });

  it('does not show one clinician another clinician’s follow-up tasks', async () => {
    const note = await newNote();
    await create(note.id, note.version, [proposal({ fingerprint: 'visible-1' })]);

    assert.equal((await listFor(note.id)).length, 1);
    assert.equal((await listFor(note.id, otherActor)).length, 0);
  });

  it('flags a task whose source note was revised, without touching the task', async () => {
    // A note being edited says nothing about whether the referral it promised
    // should still be sent. Cancelling or rewriting the task on that basis
    // would be changing clinical work on the strength of a typo fix.
    const note = await newNote();
    const created = await create(note.id, note.version, [proposal({ fingerprint: 'revise-1' })]);

    assert.equal((await listFor(note.id))[0]?.source_changed, false);

    await db.withActor(actor, (tx) =>
      tx.query(`UPDATE public.patient_notes SET notes = 'PLAN: revised.' WHERE id = $1`, [note.id]),
    );

    const after = (await listFor(note.id))[0];
    assert.equal(after?.source_changed, true);
    assert.equal(after?.status, 'pending', 'the task is not cancelled or completed');
    assert.equal(after?.title, 'Refer to cardiology', 'and it is not rewritten');

    // Reconciling records that the clinician looked; it does not change the
    // task either.
    await db.withActor(actor, (tx) =>
      tx.query(`SELECT public.reconcile_task_source($1)`, [created.created[0]!.id]),
    );
    const reconciled = (await listFor(note.id))[0];
    assert.equal(reconciled?.source_changed, false);
    assert.ok(reconciled?.source_reconciled_at);
    assert.equal(reconciled?.status, 'pending');
  });

  it('raises the flag again when the note is edited a second time', async () => {
    // Moving the recorded version forward rather than clearing a boolean is
    // what makes this work. A flag cleared once would mark the task reconciled
    // against every future version of the note as well.
    const note = await newNote();
    const created = await create(note.id, note.version, [proposal({ fingerprint: 'revise-2' })]);
    await db.withActor(actor, (tx) =>
      tx.query(`UPDATE public.patient_notes SET notes = 'PLAN: first revision.' WHERE id = $1`, [note.id]),
    );
    await db.withActor(actor, (tx) =>
      tx.query(`SELECT public.reconcile_task_source($1)`, [created.created[0]!.id]),
    );
    await db.withActor(actor, (tx) =>
      tx.query(`UPDATE public.patient_notes SET notes = 'PLAN: second revision.' WHERE id = $1`, [note.id]),
    );

    assert.equal((await listFor(note.id))[0]?.source_changed, true);
  });

  it('returns every task the note produced, not just the first', async () => {
    // The bug the end-to-end run caught. This was a set-returning function,
    // and the generic /rpc route reads rows[0] — so a note with three tasks
    // reported one, which is a wrong answer that looks like a right one.
    const note = await newNote();
    await create(note.id, note.version, [
      proposal({ title: 'Refer to cardiology', fingerprint: 'many-1' }),
      proposal({ title: 'Book bloods', fingerprint: 'many-2' }),
      proposal({ title: 'Call with results', fingerprint: 'many-3' }),
    ]);

    const listed = await listFor(note.id);
    assert.equal(listed.length, 3);
    assert.deepEqual(
      listed.map((t) => t.title).sort(),
      ['Book bloods', 'Call with results', 'Refer to cardiology'],
    );
  });

  it('reports a due date as a calendar string, not shifted by a timezone', async () => {
    const note = await newNote();
    await create(note.id, note.version, [
      proposal({ due_date: OTHER_DUE, fingerprint: 'shape-date' }),
    ]);
    assert.equal((await listFor(note.id))[0]?.due_date, OTHER_DUE);
  });

  it('returns an empty array for a note that produced nothing', async () => {
    // Not null. The client distinguishes "no tasks" from "the read failed",
    // and a null would collapse the two.
    const note = await newNote();
    assert.deepEqual(await listFor(note.id), []);
  });

  it('cannot reconcile another clinician’s task', async () => {
    const note = await newNote();
    const created = await create(note.id, note.version, [proposal({ fingerprint: 'reconcile-authz' })]);
    await assert.rejects(
      db.withActor(otherActor, (tx) =>
        tx.query(`SELECT public.reconcile_task_source($1)`, [created.created[0]!.id]),
      ),
      (error: { code?: string }) => error.code === '42501',
    );
  });

  it('keeps the task when its source note is deleted, losing only the link', async () => {
    // A task outlives its note. Cascading the delete would remove outstanding
    // clinical work as a side effect of tidying a chart.
    const note = await newNote();
    const created = await create(note.id, note.version, [proposal({ fingerprint: 'orphan-1' })]);
    await db.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.note_revisions WHERE note_id = $1`, [note.id]);
      await tx.query(`DELETE FROM public.patient_notes WHERE id = $1`, [note.id]);
    });

    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ source_note_id: string | null; title: string; source_quote: string }>(
        `SELECT source_note_id, title, source_quote FROM public.tasks WHERE id = $1`,
        [created.created[0]!.id],
      ),
    );
    assert.equal(rows[0]?.source_note_id, null);
    assert.equal(rows[0]?.title, 'Refer to cardiology');
    // The quote survives, so the task still says what it was justified by.
    assert.equal(rows[0]?.source_quote, 'I will refer him to cardiology');
  });
});
