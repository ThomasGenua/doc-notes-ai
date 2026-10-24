import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * Closing, reopening, rescheduling and withdrawing a follow-up commitment.
 *
 * Against real Postgres as the non-BYPASSRLS API role, for the same reason the
 * creation suite is: every claim here is about what the database refuses, and
 * a mock would only prove this file's idea of the rules.
 *
 * The four properties that carry the feature:
 *
 *   1. Completing a reminder records a decision about the REMINDER and writes
 *      nothing that could be read as "the referral was sent". Nothing in any
 *      clinical table moves, and the closure vocabulary names the elsewhere in
 *      the value itself.
 *   2. The link back to the note — its id, the version the task was justified
 *      by, the quote, the fingerprint — survives every action untouched, and
 *      closing a task does not quietly reconcile it against a note nobody
 *      re-read.
 *   3. A task that moved since the screen drew it is refused, not overwritten;
 *      a retried request that already landed is replayed, not applied twice.
 *   4. The history is append-only and is the caller's own. It cannot be
 *      edited, deleted, or read by another clinician.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.DATABASE_ADMIN_URL);

/**
 * Due dates relative to today. A task cannot be created or moved into the
 * past, so a literal date in this file stops being valid on the day it passes.
 * Far enough out that a clinic-zone day boundary cannot matter.
 */
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const CREATED_DUE = inDays(30);
const RESCHEDULED_DUE = inDays(45);
const RESCHEDULED_AGAIN_DUE = inDays(47);
const LATER_DUE = inDays(75);

describe('follow-up commitment lifecycle', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const physicianId = randomUUID();
  const otherPhysicianId = randomUUID();
  const patientId = randomUUID();
  const actor = { userId: physicianId, email: 'lifecycle@test.local' };
  const otherActor = { userId: otherPhysicianId, email: 'other-lifecycle@test.local' };

  interface ListedTask {
    id: string;
    title: string;
    status: string;
    due_date: string | null;
    updated_at: string;
    completed_at: string | null;
    closure_outcome: string | null;
    closure_note: string | null;
    source_changed: boolean;
    source_note_version: number | null;
    source_quote: string | null;
    proposal_fingerprint: string | null;
    event_count: number;
  }

  interface HistoryEvent {
    id: string;
    action: string;
    from_status: string;
    to_status: string;
    from_due_date: string | null;
    to_due_date: string | null;
    outcome: string | null;
    note: string | null;
    source_note_id: string | null;
    source_note_version: number | null;
  }

  interface History {
    task_id: string;
    status: string;
    origin: string;
    source_note_id: string | null;
    source_note_version: number | null;
    events: HistoryEvent[];
  }

  interface ActResult {
    task_id: string;
    status: string;
    due_date: string | null;
    closure_outcome: string | null;
    closure_note: string | null;
    updated_at: string;
    idempotent: boolean;
  }

  async function newNote(text = 'PLAN: I will refer him to cardiology.') {
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ id: string; version: number }>(
        `INSERT INTO public.patient_notes (physician_id, patient_id, patient_name, notes, status)
         VALUES ($1, $2, 'Life Cycle', $3, 'soap_pending')
         RETURNING id, version`,
        [physicianId, patientId, text],
      ),
    );
    return rows[0]!;
  }

  /** A note with one follow-up task on it, listed as the screen lists it. */
  async function noteWithTask(
    overrides: Record<string, unknown> = {},
  ): Promise<{ note: { id: string; version: number }; task: ListedTask }> {
    const note = await newNote();
    await db.withActor(actor, (tx) =>
      tx.query(`SELECT public.create_note_follow_up_tasks($1, $2, $3::jsonb, NULL)`, [
        note.id,
        note.version,
        JSON.stringify([
          {
            title: 'Refer to cardiology',
            description: 'From the documented plan.',
            task_type: 'referral',
            priority: 'medium',
            due_date: CREATED_DUE,
            source_quote: 'I will refer him to cardiology',
            fingerprint: `fp-${randomUUID()}`,
            ...overrides,
          },
        ]),
      ]),
    );
    const [task] = await listFor(note.id);
    return { note, task: task! };
  }

  /**
   * A task that is already overdue. Time passing is the only legitimate way to
   * get one — a task cannot be created or moved into the past — so the test
   * backdates it with the lifecycle guards held off for that one statement.
   * The triggers are back on before the transaction commits, so no other
   * session ever sees them disabled.
   */
  async function overdueTask(): Promise<{ note: { id: string; version: number }; task: ListedTask }> {
    const { note, task } = await noteWithTask();
    await db.withoutActor(async (tx) => {
      await tx.query(`ALTER TABLE public.tasks DISABLE TRIGGER tasks_guard_lifecycle`);
      await tx.query(`ALTER TABLE public.tasks DISABLE TRIGGER tasks_audit_lifecycle`);
      await tx.query(`UPDATE public.tasks SET due_date = '2000-01-01' WHERE id = $1`, [task.id]);
      await tx.query(`ALTER TABLE public.tasks ENABLE TRIGGER tasks_guard_lifecycle`);
      await tx.query(`ALTER TABLE public.tasks ENABLE TRIGGER tasks_audit_lifecycle`);
    });
    const [overdue] = await listFor(note.id);
    return { note, task: overdue! };
  }

  async function listFor(noteId: string, who = actor): Promise<ListedTask[]> {
    const { rows } = await db.withActor(who, (tx) =>
      tx.query<{ result: ListedTask[] }>(`SELECT public.note_follow_up_tasks($1) AS result`, [noteId]),
    );
    return rows[0]!.result;
  }

  async function historyFor(taskId: string, who = actor): Promise<History | null> {
    const { rows } = await db.withActor(who, (tx) =>
      tx.query<{ result: History | null }>(`SELECT public.follow_up_task_history($1) AS result`, [
        taskId,
      ]),
    );
    return rows[0]!.result;
  }

  /** The RPC, called exactly as server/src/data/rpc.ts calls it: by name. */
  async function act(
    args: {
      p_task_id: string;
      p_action: string;
      p_expected_updated_at: string;
      p_outcome?: string | null;
      p_due_date?: string | null;
      p_note?: string | null;
      p_idempotency_key?: string | null;
    },
    who = actor,
  ): Promise<ActResult> {
    const { rows } = await db.withActor(who, (tx) =>
      tx.query<{ result: ActResult }>(
        `SELECT public.act_on_follow_up_task(
           p_task_id => $1, p_action => $2, p_expected_updated_at => $3,
           p_outcome => $4, p_due_date => $5, p_note => $6, p_idempotency_key => $7
         ) AS result`,
        [
          args.p_task_id,
          args.p_action,
          args.p_expected_updated_at,
          args.p_outcome ?? null,
          args.p_due_date ?? null,
          args.p_note ?? null,
          args.p_idempotency_key ?? null,
        ],
      ),
    );
    return rows[0]!.result;
  }

  async function taskRow(taskId: string) {
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{
        status: string;
        due_date: string | null;
        completed_at: string | null;
        closure_outcome: string | null;
        closure_note: string | null;
        source_note_id: string | null;
        source_note_version: number | null;
        source_quote: string | null;
        source_appointment_id: string | null;
        source_reconciled_at: string | null;
        origin: string;
        proposal_fingerprint: string | null;
        title: string;
        patient_id: string | null;
      }>(
        `SELECT status, to_char(due_date, 'YYYY-MM-DD') AS due_date, completed_at,
                closure_outcome, closure_note, source_note_id, source_note_version,
                source_quote, source_appointment_id, source_reconciled_at, origin,
                proposal_fingerprint, title, patient_id
           FROM public.tasks WHERE id = $1`,
        [taskId],
      ),
    );
    return rows[0]!;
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
         VALUES ($1, $2, 'Life', 'Cycle')`,
        [patientId, physicianId],
      );
    });
  });

  after(async () => {
    await db.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      const owners = [[physicianId, otherPhysicianId]];
      await tx.query(
        `DELETE FROM public.task_events WHERE physician_id = ANY($1::uuid[])`,
        owners,
      );
      await tx.query(`DELETE FROM public.tasks WHERE physician_id = ANY($1::uuid[])`, owners);
      await tx.query(`DELETE FROM public.note_revisions WHERE physician_id = ANY($1::uuid[])`, owners);
      await tx.query(`DELETE FROM public.patient_notes WHERE physician_id = ANY($1::uuid[])`, owners);
      await tx.query(
        `DELETE FROM public.command_idempotency WHERE physician_id = ANY($1::uuid[])`,
        owners,
      );
      await tx.query(`DELETE FROM public.patients WHERE physician_id = ANY($1::uuid[])`, owners);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1::uuid[])`, owners);
    });
    await db.pool.end();
    if (db.adminPool !== db.pool) await db.adminPool.end();
  });

  // -------------------------------------------------------------------------
  // What completing one means, and what it must never mean
  // -------------------------------------------------------------------------

  it('completes a reminder and records why, in words about the reminder', async () => {
    const { task } = await noteWithTask();
    const result = await act({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'actioned-elsewhere',
      p_note: 'Referral faxed from the EMR.',
    });

    assert.equal(result.status, 'completed');
    assert.equal(result.closure_outcome, 'actioned-elsewhere');

    const row = await taskRow(task.id);
    assert.equal(row.status, 'completed');
    assert.equal(row.closure_outcome, 'actioned-elsewhere');
    assert.equal(row.closure_note, 'Referral faxed from the EMR.');
    assert.ok(row.completed_at, 'the moment the REMINDER was closed');
  });

  it('refuses a completion that does not say what closing it means', async () => {
    // The whole point. A bare "done" is what the next reader takes to mean the
    // referral went, and this system has no way to know whether it did.
    const { task } = await noteWithTask();
    await assert.rejects(
      act({ p_task_id: task.id, p_action: 'complete', p_expected_updated_at: task.updated_at }),
      (e: { code?: string; message?: string }) =>
        e.code === '22023' && /needs an outcome/.test(e.message ?? ''),
    );
    assert.equal((await taskRow(task.id)).status, 'pending');
  });

  it('refuses an outcome borrowed from the other vocabulary', async () => {
    // "cancelled: patient-declined" and "completed: patient-declined" are
    // different claims, and only one of them is true of a completed reminder.
    const { task } = await noteWithTask();
    await assert.rejects(
      act({
        p_task_id: task.id,
        p_action: 'complete',
        p_expected_updated_at: task.updated_at,
        p_outcome: 'patient-declined',
      }),
      (e: { code?: string }) => e.code === '22023',
    );
    const open = await noteWithTask();
    await assert.rejects(
      act({
        p_task_id: open.task.id,
        p_action: 'cancel',
        p_expected_updated_at: open.task.updated_at,
        p_outcome: 'actioned-elsewhere',
      }),
      (e: { code?: string }) => e.code === '22023',
    );
  });

  it('writes nothing to any table that would mean the clinical act happened', async () => {
    // The claim this feature must not make. Completing a reminder is a note to
    // self; it is not a referral, an order, an appointment or a message to the
    // patient, and none of those tables may gain a row because of it.
    const { task } = await noteWithTask();

    const counts = async () => {
      const { rows } = await db.withoutActor((tx) =>
        tx.query<{ referrals: string; appointments: string; prescriptions: string; lab_orders: string; portal_messages: string }>(
          `SELECT (SELECT count(*) FROM public.referrals   WHERE patient_id = $1) AS referrals,
                  (SELECT count(*) FROM public.appointments WHERE patient_id = $1) AS appointments,
                  (SELECT count(*) FROM public.prescriptions WHERE patient_id = $1) AS prescriptions,
                  (SELECT count(*) FROM public.lab_orders   WHERE patient_id = $1) AS lab_orders,
                  (SELECT count(*) FROM public.portal_messages WHERE patient_id = $1) AS portal_messages`,
          [patientId],
        ),
      );
      return rows[0]!;
    };

    const before = await counts();
    await act({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'actioned-elsewhere',
    });
    assert.deepEqual(await counts(), before, 'closing a reminder moved something clinical');
  });

  it('records a closure the clinician can tell apart from the work being done', async () => {
    // 'no-action-needed' and 'actioned-elsewhere' both close the reminder and
    // mean opposite things about the visit. Collapsing them into "completed"
    // is the loss this vocabulary exists to prevent.
    const a = await noteWithTask();
    const b = await noteWithTask();
    await act({
      p_task_id: a.task.id,
      p_action: 'complete',
      p_expected_updated_at: a.task.updated_at,
      p_outcome: 'actioned-elsewhere',
    });
    await act({
      p_task_id: b.task.id,
      p_action: 'complete',
      p_expected_updated_at: b.task.updated_at,
      p_outcome: 'no-action-needed',
    });
    assert.equal((await taskRow(a.task.id)).closure_outcome, 'actioned-elsewhere');
    assert.equal((await taskRow(b.task.id)).closure_outcome, 'no-action-needed');
  });

  // -------------------------------------------------------------------------
  // The link back to the note
  // -------------------------------------------------------------------------

  it('carries the source of the commitment through every action unchanged', async () => {
    const { note, task } = await noteWithTask();
    const start = await taskRow(task.id);

    let token = task.updated_at;
    const steps: Array<Record<string, unknown>> = [
      { p_action: 'complete', p_outcome: 'actioned-elsewhere' },
      { p_action: 'reopen' },
      { p_action: 'reschedule', p_due_date: RESCHEDULED_DUE },
      { p_action: 'cancel', p_outcome: 'no-longer-indicated' },
      { p_action: 'reopen' },
    ];
    for (const step of steps) {
      const result = await act({
        p_task_id: task.id,
        p_expected_updated_at: token,
        ...step,
      } as Parameters<typeof act>[0]);
      token = result.updated_at;

      const row = await taskRow(task.id);
      assert.equal(row.source_note_id, note.id, `${step.p_action} lost the note link`);
      assert.equal(row.source_note_version, start.source_note_version);
      assert.equal(row.source_quote, 'I will refer him to cardiology');
      assert.equal(row.proposal_fingerprint, start.proposal_fingerprint);
      assert.equal(row.origin, 'note-review');
      assert.equal(row.patient_id, patientId);
      assert.equal(row.title, 'Refer to cardiology');
    }
  });

  it('does not reconcile the source as a side effect of closing the work', async () => {
    // Two separate judgements. "This work is done" says nothing about whether
    // the task still reflects a note that has since been rewritten, and a
    // completion that moved source_note_version would clear a flag nobody
    // looked at.
    const { note, task } = await noteWithTask();
    await db.withActor(actor, (tx) =>
      tx.query(`UPDATE public.patient_notes SET notes = 'PLAN: rewritten.' WHERE id = $1`, [note.id]),
    );
    const flagged = (await listFor(note.id))[0]!;
    assert.equal(flagged.source_changed, true);

    await act({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: flagged.updated_at,
      p_outcome: 'actioned-elsewhere',
    });

    const closed = (await listFor(note.id))[0]!;
    assert.equal(closed.status, 'completed');
    assert.equal(closed.source_changed, true, 'closing the task silently reconciled it');
    assert.equal((await taskRow(task.id)).source_reconciled_at, null);
  });

  it('leaves the note itself untouched, including one that has been signed', async () => {
    // Signed-note immutability is enforced by a trigger, so a lifecycle action
    // that reached the note at all would fail loudly rather than corrupt it —
    // which is exactly why this asserts the note is unchanged rather than that
    // the call succeeded.
    const { note, task } = await noteWithTask();
    await db.withActor(actor, (tx) =>
      tx.query(`UPDATE public.patient_notes SET status = 'approved' WHERE id = $1`, [note.id]),
    );
    const { rows: signedRows } = await db.withActor(actor, (tx) =>
      tx.query<{ version: number; notes: string; signed_at: string | null }>(
        `SELECT version, notes, signed_at FROM public.patient_notes WHERE id = $1`,
        [note.id],
      ),
    );
    const signed = signedRows[0]!;
    assert.ok(signed.signed_at, 'the fixture did not actually sign the note');

    const fresh = (await listFor(note.id))[0]!;
    const result = await act({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: fresh.updated_at,
      p_outcome: 'actioned-elsewhere',
    });
    assert.equal(result.status, 'completed', 'a signed note must not freeze its follow-ups');

    const { rows: afterRows } = await db.withActor(actor, (tx) =>
      tx.query<{ version: number; notes: string; signed_at: string | null }>(
        `SELECT version, notes, signed_at FROM public.patient_notes WHERE id = $1`,
        [note.id],
      ),
    );
    assert.deepEqual(afterRows[0], signed);
  });

  // -------------------------------------------------------------------------
  // Concurrency
  // -------------------------------------------------------------------------

  it('refuses an action against a task that moved since the screen drew it', async () => {
    // Two tabs on the same note. The first completes; the second is still
    // holding the state from before, and rescheduling on that basis would
    // reopen a closed commitment without anyone deciding to.
    const { task } = await noteWithTask();
    const stale = task.updated_at;

    await act({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: stale,
      p_outcome: 'actioned-elsewhere',
    });

    await assert.rejects(
      act({
        p_task_id: task.id,
        p_action: 'reschedule',
        p_expected_updated_at: stale,
        p_due_date: LATER_DUE,
      }),
      (e: { code?: string; message?: string }) =>
        e.code === '40001' && /changed since it was read/.test(e.message ?? ''),
    );
    assert.equal((await taskRow(task.id)).status, 'completed');
  });

  it('requires the token rather than treating its absence as agreement', async () => {
    const { task } = await noteWithTask();
    for (const token of ['', '   ', 'not-a-timestamp']) {
      await assert.rejects(
        act({
          p_task_id: task.id,
          p_action: 'complete',
          p_expected_updated_at: token,
          p_outcome: 'actioned-elsewhere',
        }),
        (e: { code?: string }) => e.code === '22023',
        `token ${JSON.stringify(token)} was accepted`,
      );
    }
    assert.equal((await taskRow(task.id)).status, 'pending');
  });

  it('hands back a token that can be used immediately, without re-reading', async () => {
    const { task } = await noteWithTask();
    const closed = await act({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'actioned-elsewhere',
    });
    const reopened = await act({
      p_task_id: task.id,
      p_action: 'reopen',
      p_expected_updated_at: closed.updated_at,
    });
    assert.equal(reopened.status, 'pending');
  });

  it('replays a retried action instead of applying it twice', async () => {
    // The timeout case. The first attempt landed and moved the token, so a
    // retry without the receipt would be refused as a concurrent change — and
    // the clinician would be told their own click conflicted with itself.
    const { task } = await noteWithTask();
    const key = `retry-${randomUUID()}`;
    const first = await act({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'actioned-elsewhere',
      p_idempotency_key: key,
    });
    const second = await act({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'actioned-elsewhere',
      p_idempotency_key: key,
    });

    assert.equal(first.idempotent, false);
    assert.equal(second.idempotent, true, 'a replay must say it is one');
    assert.equal(second.status, first.status);
    assert.equal(second.updated_at, first.updated_at);

    const history = await historyFor(task.id);
    assert.equal(history?.events.length, 1, 'the retry was recorded as a second action');
  });

  // -------------------------------------------------------------------------
  // Legal transitions
  // -------------------------------------------------------------------------

  it('refuses to close a reminder that is already closed', async () => {
    const { task } = await noteWithTask();
    const closed = await act({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'actioned-elsewhere',
    });
    for (const step of [
      { p_action: 'complete', p_outcome: 'actioned-elsewhere' },
      { p_action: 'cancel', p_outcome: 'duplicate' },
      { p_action: 'reschedule', p_due_date: LATER_DUE },
    ]) {
      await assert.rejects(
        act({
          p_task_id: task.id,
          p_expected_updated_at: closed.updated_at,
          ...step,
        } as Parameters<typeof act>[0]),
        (e: { code?: string }) => e.code === '55000',
        `${step.p_action} on a completed reminder was allowed`,
      );
    }
  });

  it('refuses to reopen something that was never closed', async () => {
    const { task } = await noteWithTask();
    await assert.rejects(
      act({ p_task_id: task.id, p_action: 'reopen', p_expected_updated_at: task.updated_at }),
      (e: { code?: string }) => e.code === '55000',
    );
  });

  it('refuses an action it does not have', async () => {
    const { task } = await noteWithTask();
    for (const action of ['delete', 'archive', 'send-referral', '']) {
      await assert.rejects(
        act({ p_task_id: task.id, p_action: action, p_expected_updated_at: task.updated_at }),
        (e: { code?: string }) => e.code === '22023',
        `action ${JSON.stringify(action)} was accepted`,
      );
    }
  });

  // -------------------------------------------------------------------------
  // Reopening and rescheduling
  // -------------------------------------------------------------------------

  it('reopening clears the closure without erasing that it happened', async () => {
    const { task } = await noteWithTask();
    const closed = await act({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'actioned-elsewhere',
      p_note: 'Faxed from the EMR.',
    });
    await act({
      p_task_id: task.id,
      p_action: 'reopen',
      p_expected_updated_at: closed.updated_at,
      p_note: 'The fax bounced.',
    });

    const row = await taskRow(task.id);
    assert.equal(row.status, 'pending');
    assert.equal(row.closure_outcome, null);
    assert.equal(row.closure_note, null);
    assert.equal(row.completed_at, null, 'a reopened reminder is not still completed');

    const history = await historyFor(task.id);
    assert.equal(history?.events.length, 2);
    assert.equal(history?.events[0]?.outcome, 'actioned-elsewhere');
    assert.equal(history?.events[0]?.note, 'Faxed from the EMR.');
    assert.equal(history?.events[1]?.action, 'reopened');
    assert.equal(history?.events[1]?.note, 'The fax bounced.');
  });

  it('reschedules the due date and leaves the status where it was', async () => {
    const { task } = await noteWithTask();
    const moved = await act({
      p_task_id: task.id,
      p_action: 'reschedule',
      p_expected_updated_at: task.updated_at,
      p_due_date: RESCHEDULED_AGAIN_DUE,
      p_note: 'Patient away until November.',
    });

    assert.equal(moved.status, 'pending');
    assert.equal(moved.due_date, RESCHEDULED_AGAIN_DUE);

    const row = await taskRow(task.id);
    // The date lands on the day it was set, not the day before — the column is
    // `date` and anything that casts through timestamptz moves it west of
    // Greenwich, which is all of Canada.
    assert.equal(row.due_date, RESCHEDULED_AGAIN_DUE);
    assert.equal(row.closure_outcome, null, 'rescheduling is not a closure');
    assert.equal(row.closure_note, null);

    const [event] = (await historyFor(task.id))!.events;
    assert.equal(event?.action, 'rescheduled');
    assert.equal(event?.from_due_date, CREATED_DUE);
    assert.equal(event?.to_due_date, RESCHEDULED_AGAIN_DUE);
    assert.equal(event?.note, 'Patient away until November.');
  });

  it('can take the due date off entirely', async () => {
    // "No due date" is a legitimate outcome on the way in, so it has to be
    // reachable on the way through.
    const { task } = await noteWithTask();
    const cleared = await act({
      p_task_id: task.id,
      p_action: 'reschedule',
      p_expected_updated_at: task.updated_at,
      p_due_date: '',
    });
    assert.equal(cleared.due_date, null);
    assert.equal((await taskRow(task.id)).due_date, null);
  });

  it('refuses a date that is not one, and a move to the date it already has', async () => {
    const { task } = await noteWithTask();
    for (const due of ['next tuesday', '2026-13-01', '15/10/2026', CREATED_DUE]) {
      await assert.rejects(
        act({
          p_task_id: task.id,
          p_action: 'reschedule',
          p_expected_updated_at: task.updated_at,
          p_due_date: due,
        }),
        (e: { code?: string }) => e.code === '22023',
        `due date ${JSON.stringify(due)} was accepted`,
      );
    }
  });

  it('cancelling withdraws the commitment without marking it done', async () => {
    const { task } = await noteWithTask();
    await act({
      p_task_id: task.id,
      p_action: 'cancel',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'patient-declined',
      p_note: 'Patient declined the referral at the visit.',
    });

    const row = await taskRow(task.id);
    assert.equal(row.status, 'cancelled');
    assert.equal(row.closure_outcome, 'patient-declined');
    assert.equal(row.completed_at, null, 'a withdrawn commitment must not read as completed');
    // Still the same commitment, still attached to the plan it came from.
    assert.equal(row.title, 'Refer to cardiology');
    assert.equal(row.source_quote, 'I will refer him to cardiology');
  });

  // -------------------------------------------------------------------------
  // The history
  // -------------------------------------------------------------------------

  it('tells the whole sequence in order, with the note each step was against', async () => {
    const { note, task } = await noteWithTask();
    let token = task.updated_at;
    for (const step of [
      { p_action: 'reschedule', p_due_date: RESCHEDULED_AGAIN_DUE },
      { p_action: 'complete', p_outcome: 'actioned-elsewhere' },
      { p_action: 'reopen' },
      { p_action: 'cancel', p_outcome: 'duplicate' },
    ]) {
      ({ updated_at: token } = await act({
        p_task_id: task.id,
        p_expected_updated_at: token,
        ...step,
      } as Parameters<typeof act>[0]));
    }

    const history = await historyFor(task.id);
    assert.equal(history?.origin, 'note-review');
    assert.equal(history?.source_note_id, note.id);
    assert.deepEqual(
      history?.events.map((e) => e.action),
      ['rescheduled', 'completed', 'reopened', 'cancelled'],
    );
    // Each step says where it started, so "completed twice" and "completed,
    // reopened, completed" are not the same row read twice.
    assert.deepEqual(
      history?.events.map((e) => `${e.from_status}->${e.to_status}`),
      ['pending->pending', 'pending->completed', 'completed->pending', 'pending->cancelled'],
    );
    for (const event of history!.events) {
      assert.equal(event.source_note_id, note.id, 'a step lost the note it was against');
    }
  });

  it('keeps saying which note the commitment came from after the note is deleted', async () => {
    // tasks.source_note_id is ON DELETE SET NULL, so a history that reached
    // through the task would go blank at the moment it matters most.
    const { note, task } = await noteWithTask();
    await act({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'actioned-elsewhere',
    });

    await db.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.note_revisions WHERE note_id = $1`, [note.id]);
      await tx.query(`DELETE FROM public.patient_notes WHERE id = $1`, [note.id]);
    });

    const history = await historyFor(task.id);
    assert.equal(history?.source_note_id, null, 'the task link is cleared, as designed');
    assert.equal(history?.events[0]?.source_note_id, note.id, 'the history forgot too');
  });

  it('the history cannot be edited or deleted, by anybody holding a session', async () => {
    const { task } = await noteWithTask();
    await act({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'actioned-elsewhere',
    });

    for (const statement of [
      `UPDATE public.task_events SET outcome = 'no-action-needed' WHERE task_id = $1`,
      `UPDATE public.task_events SET note = 'never happened' WHERE task_id = $1`,
      `DELETE FROM public.task_events WHERE task_id = $1`,
    ]) {
      await assert.rejects(
        db.withActor(actor, (tx) => tx.query(statement, [task.id])),
        (e: { code?: string }) => e.code === '42501',
        `an authenticated caller could run: ${statement}`,
      );
    }
    assert.equal((await historyFor(task.id))?.events.length, 1);
  });

  it('the history cannot be emptied, which RLS alone would not have stopped', async () => {
    // The one statement row security does not see. There is no per-row check
    // to fail, so the privilege IS the authorisation — and gptdoc_api is a
    // member of both authenticated and service_role, so a grant left on either
    // is a grant to the connection serving this request. It held TRUNCATE on
    // 54 public tables, the consent ledger and the note history among them,
    // until 0013.
    const { task } = await noteWithTask();
    await act({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'actioned-elsewhere',
    });

    await assert.rejects(
      db.withActor(actor, (tx) => tx.query(`TRUNCATE public.task_events`)),
      (e: { code?: string }) => e.code === '42501',
      'the API role can empty the audit history',
    );
    assert.equal((await historyFor(task.id))?.events.length, 1);
  });

  it('cannot forge a history entry against another clinician', async () => {
    const { task } = await noteWithTask();
    await assert.rejects(
      db.withActor(otherActor, (tx) =>
        tx.query(
          `INSERT INTO public.task_events (task_id, physician_id, action, from_status, to_status)
           VALUES ($1, $2, 'completed', 'pending', 'completed')`,
          [task.id, physicianId],
        ),
      ),
      (e: { code?: string }) => e.code === '42501',
    );
  });

  // -------------------------------------------------------------------------
  // Ownership
  // -------------------------------------------------------------------------

  it('cannot act on another clinician’s commitment', async () => {
    // Not "forbidden" — not found. Telling a caller that a task exists but is
    // not theirs is itself a disclosure.
    const { task } = await noteWithTask();
    for (const step of [
      { p_action: 'complete', p_outcome: 'actioned-elsewhere' },
      { p_action: 'cancel', p_outcome: 'duplicate' },
      { p_action: 'reschedule', p_due_date: LATER_DUE },
      { p_action: 'reopen' },
    ]) {
      await assert.rejects(
        act(
          {
            p_task_id: task.id,
            p_expected_updated_at: task.updated_at,
            ...step,
          } as Parameters<typeof act>[0],
          otherActor,
        ),
        (e: { code?: string; message?: string }) =>
          e.code === '42501' && /task not found/.test(e.message ?? ''),
        `${step.p_action} crossed a physician boundary`,
      );
    }
    assert.equal((await taskRow(task.id)).status, 'pending');
  });

  it('does not show one clinician another clinician’s history', async () => {
    const { task } = await noteWithTask();
    await act({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'actioned-elsewhere',
    });
    assert.equal(await historyFor(task.id, otherActor), null);
  });

  it('is refused for a task that does not exist at all', async () => {
    await assert.rejects(
      act({
        p_task_id: randomUUID(),
        p_action: 'complete',
        p_expected_updated_at: new Date().toISOString(),
        p_outcome: 'actioned-elsewhere',
      }),
      (e: { code?: string }) => e.code === '42501',
    );
  });

  // -------------------------------------------------------------------------
  // What the note's list reports
  // -------------------------------------------------------------------------

  it('reports the token and the closure alongside each task', async () => {
    const { note, task } = await noteWithTask();
    assert.ok(task.updated_at, 'the screen has nothing to act with');
    assert.equal(task.closure_outcome, null);
    assert.equal(task.event_count, 0);

    await act({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'no-action-needed',
      p_note: 'Reviewed at the follow-up visit.',
    });

    const [listed] = await listFor(note.id);
    assert.equal(listed?.status, 'completed');
    assert.equal(listed?.closure_outcome, 'no-action-needed');
    assert.equal(listed?.closure_note, 'Reviewed at the follow-up visit.');
    assert.equal(listed?.event_count, 1);
    assert.notEqual(listed?.updated_at, task.updated_at, 'the token did not move');
  });

  it('refuses a closure note long enough to be a second note', async () => {
    const { task } = await noteWithTask();
    await assert.rejects(
      act({
        p_task_id: task.id,
        p_action: 'complete',
        p_expected_updated_at: task.updated_at,
        p_outcome: 'actioned-elsewhere',
        p_note: 'x'.repeat(2001),
      }),
      (e: { code?: string }) => e.code === '22023',
    );
  });

  it('constrains statuses and requires a closure outcome even outside the RPC', async () => {
    const { task } = await noteWithTask();
    await assert.rejects(db.withActor(actor, tx => tx.query(`UPDATE public.tasks SET status='banana' WHERE id=$1`, [task.id])),
      (error: { code?: string }) => error.code === '23514');
    await assert.rejects(db.withActor(actor, tx => tx.query(`UPDATE public.tasks SET status='completed' WHERE id=$1`, [task.id])),
      (error: { code?: string }) => error.code === '22023');
    await db.withActor(actor, tx => tx.query(`UPDATE public.tasks SET status='in-progress' WHERE id=$1`, [task.id]));
    assert.equal((await historyFor(task.id))?.events[0]?.action, 'started');
  });

  it('refuses past-date rescheduling on the server, but still lets overdue work close', async () => {
    const { task } = await overdueTask();
    await assert.rejects(act({ p_task_id: task.id, p_action: 'reschedule', p_expected_updated_at: task.updated_at, p_due_date: '2000-01-02' }),
      (error: { code?: string }) => error.code === '22023');
    await act({ p_task_id: task.id, p_action: 'complete', p_expected_updated_at: task.updated_at, p_outcome: 'no-action-needed' });
    assert.equal((await taskRow(task.id)).status, 'completed');
  });

  it('uses the server clinic timezone, not the database session timezone', async () => {
    for (const zone of ['America/Vancouver', 'America/Toronto', 'Pacific/Kiritimati']) {
      const { rows } = await db.withActor(actor, async tx => {
        await tx.query(`SELECT set_config('app.clinic_time_zone',$1,true)`, [zone]);
        await tx.query(`SET LOCAL TIME ZONE 'UTC'`);
        return tx.query(`SELECT public.clinic_today() = (now() AT TIME ZONE $1)::date AS matches`, [zone]);
      });
      assert.equal(rows[0]!.matches, true);
    }
  });

  it('acknowledges and snoozes only the nudge, with replay safety and owner isolation', async () => {
    const { note, task } = await overdueTask();
    const reminder = (who = actor, action = 'acknowledge', token = task.updated_at, until: string | null = null, key = randomUUID()) =>
      db.withActor(who, tx => tx.query(`SELECT public.set_task_reminder($1,$2,$3,$4,$5) AS result`, [task.id,token,action,until,key]));
    await assert.rejects(reminder(otherActor), (error: { code?: string }) => error.code === '42501');
    const key = randomUUID();
    await reminder(actor, 'acknowledge', task.updated_at, null, key);
    const replay = await reminder(actor, 'acknowledge', task.updated_at, null, key);
    assert.equal(replay.rows[0]!.result.idempotent, true);
    assert.equal((await historyFor(task.id))?.events.length, 1);
    assert.equal((await taskRow(task.id)).status, 'pending');
    assert.equal((await taskRow(task.id)).due_date, '2000-01-01');
    const queued = await db.withActor(actor, tx => tx.query(`SELECT public.due_task_reminders(1000) AS result`));
    assert.ok(!queued.rows[0]!.result.rows.some((row: { id: string }) => row.id === task.id));
    const dates = await db.withActor(actor, tx => tx.query(`SELECT to_char(public.clinic_today()+1,'YYYY-MM-DD') AS tomorrow`));
    const fresh = (await listFor(note.id))[0]!;
    await assert.rejects(reminder(actor, 'snooze', fresh.updated_at, '2000-01-01'), (error: { code?: string }) => error.code === '22023');
    await reminder(actor, 'snooze', fresh.updated_at, dates.rows[0]!.tomorrow);
    assert.equal((await taskRow(task.id)).due_date, '2000-01-01');
    assert.equal((await historyFor(task.id))?.events[1]?.action, 'snoozed');
    const latest = (await listFor(note.id))[0]!;
    await act({ p_task_id: task.id, p_action: 'reschedule', p_expected_updated_at: latest.updated_at, p_due_date: dates.rows[0]!.tomorrow });
    const reset = await db.withActor(actor, tx => tx.query(`SELECT reminder_snoozed_until,reminder_acknowledged_on FROM public.tasks WHERE id=$1`, [task.id]));
    assert.equal(reset.rows[0]!.reminder_snoozed_until, null);
    assert.equal(reset.rows[0]!.reminder_acknowledged_on, null);
  });
});
