import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * The lifecycle RPC as the browser sees it: over HTTP, through the error
 * handler, as a signed-in clinician.
 *
 * The database suite (authz/follow-up-task-lifecycle.test.ts) proves what the
 * function refuses and with which SQLSTATE. This proves the part between that
 * function and the screen: that a refusal arrives as the status and the
 * classified `code` the client keys its wording on — "somebody else moved
 * this" against "this is no longer in that state" against "not yours" — and
 * that the driver's own message text, which can quote row contents, never
 * does.
 *
 * Without the code the client can only say "reload and try again" for every
 * 409, and a clinician whose click was refused because the reminder is
 * already closed would be told to keep trying.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('act_on_follow_up_task over HTTP', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let token = '';
  let otherToken = '';
  let db: typeof import('../db.js');
  const physicianId = randomUUID();
  const otherPhysicianId = randomUUID();
  const patientId = randomUUID();
  const actor = { userId: physicianId, email: `rpc-lifecycle-${physicianId}@test.local` };

  interface Listed {
    id: string;
    updated_at: string;
  }

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    const { issueAccessToken } = await import('../auth/tokens.js');

    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $2, now()), ($3, $4, now())`,
        [physicianId, actor.email, otherPhysicianId, `rpc-other-${otherPhysicianId}@test.local`],
      );
      // Clinical routes require an active subscription (#252).
      await tx.query(
        `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status)
         VALUES ($1, 'pro_monthly', 'active'), ($2, 'pro_monthly', 'active')`,
        [physicianId, otherPhysicianId],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Rpc', 'Lifecycle')`,
        [patientId, physicianId],
      );
    });
    token = await issueAccessToken({ userId: physicianId, email: actor.email });
    otherToken = await issueAccessToken({
      userId: otherPhysicianId,
      email: `rpc-other-${otherPhysicianId}@test.local`,
    });

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      const owners = [[physicianId, otherPhysicianId]];
      await tx.query(`DELETE FROM public.task_events WHERE physician_id = ANY($1::uuid[])`, owners);
      await tx.query(`DELETE FROM public.tasks WHERE physician_id = ANY($1::uuid[])`, owners);
      await tx.query(`DELETE FROM public.note_revisions WHERE physician_id = ANY($1::uuid[])`, owners);
      await tx.query(`DELETE FROM public.patient_notes WHERE physician_id = ANY($1::uuid[])`, owners);
      await tx.query(`DELETE FROM public.command_idempotency WHERE physician_id = ANY($1::uuid[])`, owners);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = ANY($1::uuid[])`, owners);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1::uuid[])`, owners);
    });
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  /** One note with one commitment, read back the way the screen reads it. */
  async function newCommitment(): Promise<Listed> {
    const { rows } = await db.withActor(actor, (tx) =>
      tx.query<{ id: string; version: number }>(
        `INSERT INTO public.patient_notes (physician_id, patient_id, patient_name, notes, status)
         VALUES ($1, $2, 'Rpc Lifecycle', 'PLAN: refer to cardiology.', 'soap_pending')
         RETURNING id, version`,
        [physicianId, patientId],
      ),
    );
    const note = rows[0]!;
    await db.withActor(actor, async (tx) => {
      // A month out by the clinic's own clock. The lifecycle guard refuses a
      // commitment due before the clinic's today, so a fixed date ages into a
      // failure.
      const due = (await tx.query<{ due: string }>(
        `SELECT to_char(public.clinic_today() + 30, 'YYYY-MM-DD') AS due`,
      )).rows[0]!.due;
      await tx.query(`SELECT public.create_note_follow_up_tasks($1, $2, $3::jsonb, NULL)`, [
        note.id,
        note.version,
        JSON.stringify([
          { title: 'Refer to cardiology', fingerprint: `fp-${randomUUID()}`, due_date: due },
        ]),
      ]);
    });
    const listed = await db.withActor(actor, (tx) =>
      tx.query<{ result: Listed[] }>(`SELECT public.note_follow_up_tasks($1) AS result`, [note.id]),
    );
    return listed.rows[0]!.result[0]!;
  }

  const call = (body: Record<string, unknown>, bearer = token) =>
    fetch(`${baseUrl}/rpc/act_on_follow_up_task`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('refuses generic lifecycle writes, upserts and deletion, preserving exact read tokens', async () => {
    const task = await newCommitment();
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    for (const field of ['status', 'due_date', 'closure_note', 'completed_at', 'reminder_snoozed_until']) {
      const result = await fetch(`${baseUrl}/data/tasks?id=eq.${task.id}`, {
        method: 'PATCH', headers, body: JSON.stringify({ [field]: null }),
      });
      assert.equal(result.status, 403, field);
    }
    const removed = await fetch(`${baseUrl}/data/tasks?id=eq.${task.id}`, { method: 'DELETE', headers });
    assert.equal(removed.status, 403);
    const upserted = await fetch(`${baseUrl}/data/tasks?on_conflict=id`, {
      method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ id: task.id, status: 'completed' }),
    });
    assert.equal(upserted.status, 403);
    const read = await fetch(`${baseUrl}/data/tasks?id=eq.${task.id}&select=id,updated_at`, { headers });
    assert.equal(read.status, 200);
    const rows = await read.json() as Listed[];
    assert.equal(rows[0]?.updated_at, task.updated_at);
  });

  it('completes a commitment and hands back the next token', async () => {
    const task = await newCommitment();
    const res = await call({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'actioned-elsewhere',
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { status: string; updated_at: string; idempotent: boolean };
    assert.equal(body.status, 'completed');
    assert.equal(body.idempotent, false);
    assert.notEqual(body.updated_at, task.updated_at);
  });

  it('reports a concurrent change as 409 with the code the client keys on', async () => {
    const task = await newCommitment();
    const first = await call({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'actioned-elsewhere',
    });
    assert.equal(first.status, 200);

    // Same token, second tab.
    const stale = await call({
      p_task_id: task.id,
      p_action: 'reschedule',
      p_expected_updated_at: task.updated_at,
      p_due_date: '2026-12-01',
    });
    assert.equal(stale.status, 409);
    const body = (await stale.json()) as { error: string; code?: string };
    assert.equal(body.code, '40001');
    // The fixed wording, not the function's DETAIL, which quotes timestamps
    // and — on other functions — could quote anything.
    assert.match(body.error, /changed by someone else/);
    assert.doesNotMatch(body.error, /read at/);
  });

  it('tells a wrong-state refusal apart from a concurrent one', async () => {
    const task = await newCommitment();
    const closed = await call({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      p_outcome: 'actioned-elsewhere',
    });
    const { updated_at } = (await closed.json()) as { updated_at: string };

    // Fresh token, so it is not a conflict — the reminder is simply already
    // closed. Before 55000 was mapped this was a 500, "Internal server error",
    // for a decision the server made on purpose.
    const again = await call({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: updated_at,
      p_outcome: 'actioned-elsewhere',
    });
    assert.equal(again.status, 409);
    const body = (await again.json()) as { error: string; code?: string };
    assert.equal(body.code, '55000');
    assert.match(body.error, /no longer in a state/);
    assert.doesNotMatch(body.error, /this one is/);
  });

  it('answers another clinician with 403 and nothing about the task', async () => {
    const task = await newCommitment();
    const res = await call(
      {
        p_task_id: task.id,
        p_action: 'cancel',
        p_expected_updated_at: task.updated_at,
        p_outcome: 'duplicate',
      },
      otherToken,
    );
    assert.equal(res.status, 403);
    const body = (await res.json()) as { error: string; code?: string };
    assert.equal(body.code, '42501');
    assert.doesNotMatch(body.error, /Refer to cardiology/);
  });

  it('answers a bad argument with 400 and the fixed wording', async () => {
    const task = await newCommitment();
    const res = await call({
      p_task_id: task.id,
      p_action: 'complete',
      p_expected_updated_at: task.updated_at,
      // No outcome.
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { error: string; code?: string };
    assert.equal(body.code, '22023');
    assert.equal(body.error, 'That value is not allowed');
  });

  it('refuses a request that leaves out the token, before reaching the database', async () => {
    const task = await newCommitment();
    const res = await call({ p_task_id: task.id, p_action: 'complete', p_outcome: 'actioned-elsewhere' });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /p_expected_updated_at is required/);
  });

  it('is not reachable without a session', async () => {
    const res = await fetch(`${baseUrl}/rpc/act_on_follow_up_task`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_task_id: randomUUID(), p_action: 'complete', p_expected_updated_at: 'x' }),
    });
    assert.equal(res.status, 401);
  });
});
