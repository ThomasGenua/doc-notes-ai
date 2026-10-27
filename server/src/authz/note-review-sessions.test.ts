import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * `note_review_sessions` through the HTTP API — the row a browser tab opens,
 * heartbeats, and closes for one visit to a note before it is signed
 * (server/migrations/0016_note_review_sessions.sql).
 *
 * Claims worth a test rather than an assumption:
 *
 *   * A physician's own sessions only — another physician's are invisible,
 *     and cannot be opened in their name.
 *   * No DELETE: a review-time record a clinician can delete is not a
 *     measurement, same convention as pilot_metric_events.
 *   * UPDATE is real (heartbeat and close need it), but the trigger pins
 *     identity fields against rewrite, and pins the closed state once set —
 *     a stale heartbeat racing a close must not resurrect a closed session.
 *   * close_stale_review_sessions() only ever touches the caller's own rows,
 *     only past its timeout, and refuses an unreasonably short one.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('note_review_sessions', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let alice: { id: string; token: string };
  let bob: { id: string; token: string };
  let noteId: string;

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    const { issueAccessToken } = await import('../auth/tokens.js');

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    const makeUser = async () => {
      const id = randomUUID();
      const email = `review-session-${id}@test.local`;
      await db.withoutActor(async (tx) => {
        await tx.query(
          `INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
          [id, email],
        );
        // Clinical routes require an active subscription (#252).
        await tx.query(
          `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status)
           VALUES ($1, 'pro_monthly', 'active') ON CONFLICT (user_id) DO NOTHING`,
          [id],
        );
      });
      return { id, token: await issueAccessToken({ userId: id, email }) };
    };
    alice = await makeUser();
    bob = await makeUser();

    const { rows: patientRows } = await db.withoutActor((tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.patients (physician_id, first_name, last_name) VALUES ($1, 'Review', 'Session') RETURNING id`,
        [alice.id],
      ),
    );
    const patientId = patientRows[0]!.id;

    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.patient_notes (physician_id, patient_id, patient_name, notes) VALUES ($1, $2, 'Review Session Test', 'note') RETURNING id`,
        [alice.id, patientId],
      ),
    );
    noteId = rows[0]!.id;
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      const ids = [[alice.id, bob.id]];
      // patients and patient_notes both refuse a plain DELETE (archive /
      // signed-note immutability); this test's fixtures need the real thing.
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.note_review_sessions WHERE physician_id = ANY($1)`, ids);
      await tx.query(`DELETE FROM public.patient_notes WHERE physician_id = ANY($1)`, ids);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = ANY($1)`, ids);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1)`, ids);
    });
    api?.close();
  });

  const request = async (who: { token: string }, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${who.token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: response.status, body: parsed };
  };

  /** POST/PATCH with Prefer: return=representation come back as a one-row array. */
  const firstRow = <T>(body: unknown): T => (Array.isArray(body) ? body[0] : body) as T;

  const insertSession = (who: { id: string; token: string }, overrides: Record<string, unknown> = {}) =>
    request(who, 'POST', '/data/note_review_sessions', {
      id: randomUUID(),
      physician_id: who.id,
      note_id: noteId,
      device_id: randomUUID(),
      ...overrides,
    });

  it('opens a session for its own note', async () => {
    const { status, body } = await insertSession(alice);
    assert.equal(status, 201, JSON.stringify(body));
  });

  it('refuses a session claiming to be someone else', async () => {
    const { status } = await insertSession(bob, { physician_id: alice.id });
    assert.ok(status === 403 || status === 401, `expected refusal, got ${status}`);
  });

  it('refuses a session with no device id', async () => {
    const withoutDeviceId: Record<string, unknown> = {
      id: randomUUID(),
      physician_id: alice.id,
      note_id: noteId,
    };
    const { status } = await request(alice, 'POST', '/data/note_review_sessions', withoutDeviceId);
    assert.ok(status >= 400, `missing device_id should be refused, got ${status}`);
  });

  it('never shows one physician another physician\'s sessions', async () => {
    const created = await insertSession(alice);
    assert.equal(created.status, 201, JSON.stringify(created.body));

    const { status, body } = await request(bob, 'GET', `/data/note_review_sessions?note_id=eq.${noteId}&select=*`);
    assert.equal(status, 200);
    assert.deepEqual(body, [], 'bob can read alice review sessions');
  });

  it('heartbeats and closes its own session, but not another physician\'s', async () => {
    const created = await insertSession(alice);
    const row = firstRow<{ id: string }>(created.body);

    const heartbeat = await request(alice, 'PATCH', `/data/note_review_sessions?id=eq.${row.id}`, {
      active_ms: 5_000,
      last_heartbeat_at: new Date().toISOString(),
    });
    assert.equal((heartbeat.body as Array<{ active_ms: number }>)[0]?.active_ms, 5_000, JSON.stringify(heartbeat.body));

    const bobPatch = await request(bob, 'PATCH', `/data/note_review_sessions?id=eq.${row.id}`, { active_ms: 999 });
    assert.deepEqual(bobPatch.body, [], 'bob updated a row that is not his');

    const closed = await request(alice, 'PATCH', `/data/note_review_sessions?id=eq.${row.id}`, {
      closed_at: new Date().toISOString(),
      close_reason: 'approved',
      active_ms: 12_000,
    });
    assert.equal((closed.body as Array<{ close_reason: string }>)[0]?.close_reason, 'approved', JSON.stringify(closed.body));
  });

  it('refuses a close_reason outside the enum', async () => {
    const created = await insertSession(alice);
    const row = firstRow<{ id: string }>(created.body);
    const { status } = await request(alice, 'PATCH', `/data/note_review_sessions?id=eq.${row.id}`, {
      closed_at: new Date().toISOString(),
      close_reason: 'gave_up',
    });
    assert.ok(status >= 400, `unrecognised close_reason should be refused, got ${status}`);
  });

  it('has no DELETE: a review-time record a clinician can delete is not a measurement', async () => {
    const created = await insertSession(alice);
    const row = firstRow<{ id: string; active_ms: number }>(created.body);

    const del = await request(alice, 'DELETE', `/data/note_review_sessions?id=eq.${row.id}`);
    assert.ok(del.status < 500, `delete errored: ${del.status}`);

    const after = await request(alice, 'GET', `/data/note_review_sessions?id=eq.${row.id}&select=id`);
    assert.equal((after.body as unknown[]).length, 1, 'the row was deleted from a table with no DELETE policy');
  });

  it('pins identity fields against rewrite, and pins the closed state once set', async () => {
    const created = await insertSession(alice);
    const row = firstRow<{ id: string; device_id: string; opened_at: string }>(created.body);

    // An UPDATE cannot smuggle a new device_id or note_id onto an existing row.
    const rogue = await request(alice, 'PATCH', `/data/note_review_sessions?id=eq.${row.id}`, {
      device_id: randomUUID(),
      note_id: randomUUID(),
      active_ms: 1_000,
    });
    const rogueRow = (rogue.body as Array<{ device_id: string; note_id: string; active_ms: number }>)[0];
    assert.equal(rogueRow?.device_id, row.device_id, 'device_id was rewritten');
    assert.equal(rogueRow?.note_id, noteId, 'note_id was rewritten');
    assert.equal(rogueRow?.active_ms, 1_000, 'the legitimate field in the same request was not applied');

    // Close it, then race a stale heartbeat against the closed state.
    const closed = await request(alice, 'PATCH', `/data/note_review_sessions?id=eq.${row.id}`, {
      closed_at: new Date().toISOString(),
      close_reason: 'unmount',
      active_ms: 20_000,
    });
    const closedAt = (closed.body as Array<{ closed_at: string }>)[0]?.closed_at;
    assert.ok(closedAt);

    const staleHeartbeat = await request(alice, 'PATCH', `/data/note_review_sessions?id=eq.${row.id}`, {
      active_ms: 5, // a stale heartbeat that raced the close, claiming far less time
      last_heartbeat_at: new Date().toISOString(),
    });
    const afterRace = (staleHeartbeat.body as Array<{ active_ms: number; closed_at: string; close_reason: string }>)[0];
    assert.equal(afterRace?.active_ms, 20_000, 'a heartbeat after close overwrote the closed session\'s active_ms');
    assert.equal(afterRace?.closed_at, closedAt, 'a heartbeat after close reopened it');
    assert.equal(afterRace?.close_reason, 'unmount');
  });

  it('closes only the caller\'s own stale sessions, past the timeout, and refuses an unreasonably short one', async () => {
    const staleId = randomUUID();
    const freshId = randomUUID();
    const bobStaleId = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.note_review_sessions (id, physician_id, note_id, device_id, opened_at, last_heartbeat_at)
         VALUES ($1, $2, $3, $4, now() - interval '20 minutes', now() - interval '20 minutes')`,
        [staleId, alice.id, noteId, randomUUID()],
      );
      await tx.query(
        `INSERT INTO public.note_review_sessions (id, physician_id, note_id, device_id, opened_at, last_heartbeat_at)
         VALUES ($1, $2, $3, $4, now(), now())`,
        [freshId, alice.id, noteId, randomUUID()],
      );
      await tx.query(
        `INSERT INTO public.note_review_sessions (id, physician_id, note_id, device_id, opened_at, last_heartbeat_at)
         VALUES ($1, $2, $3, $4, now() - interval '20 minutes', now() - interval '20 minutes')`,
        [bobStaleId, bob.id, noteId, randomUUID()],
      );
    });

    const tooShort = await request(alice, 'POST', '/rpc/close_stale_review_sessions', { p_timeout_seconds: 10 });
    assert.ok(tooShort.status >= 400, `a 10-second timeout should be refused, got ${tooShort.status}`);

    const result = await request(alice, 'POST', '/rpc/close_stale_review_sessions', { p_timeout_seconds: 300 });
    assert.equal(result.status, 200, JSON.stringify(result.body));

    const rows = await db.withoutActor((tx) =>
      tx.query<{ id: string; closed_at: string | null; close_reason: string | null }>(
        `SELECT id, closed_at, close_reason FROM public.note_review_sessions WHERE id = ANY($1)`,
        [[staleId, freshId, bobStaleId]],
      ),
    );
    const byId = new Map(rows.rows.map((r) => [r.id, r]));
    assert.equal(byId.get(staleId)?.close_reason, 'timeout', 'alice\'s own stale session was not closed');
    assert.equal(byId.get(freshId)?.closed_at, null, 'a fresh session was closed');
    assert.equal(byId.get(bobStaleId)?.closed_at, null, 'alice\'s call closed a session that is not hers');
  });
});
