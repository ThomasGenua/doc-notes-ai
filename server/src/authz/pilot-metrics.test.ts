import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * The pilot metrics table through the HTTP API.
 *
 * Three claims worth a test rather than an assumption:
 *
 *   * A physician's events are invisible to another physician. The table holds
 *     no PHI, but "who used the scribe how much" is workforce data about a
 *     named clinician, and clinics will not accept colleagues reading each
 *     other's productivity.
 *   * The table is append-only through the API: update and delete are refused
 *     by the authz registry before RLS ever sees them. A metric a clinician
 *     can edit after the fact is not a measurement.
 *   * The CHECK constraints hold: an event name outside the enum is refused,
 *     so a typo'd event silently creating its own category cannot happen.
 *
 * Requires a database, gated like the other database tests.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('pilot_metric_events', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let alice: { id: string; token: string };
  let bob: { id: string; token: string };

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
      const email = `metrics-${id}@test.local`;
      await db.withoutActor(async (tx) => {
        await tx.query(
          `INSERT INTO public.users (id, email, email_confirmed_at)
           VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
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
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.pilot_metric_events WHERE physician_id = ANY($1)`, [
        [alice.id, bob.id],
      ]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1)`, [[alice.id, bob.id]]);
    });
    api?.close();
  });

  const request = async (
    who: { token: string },
    method: string,
    path: string,
    body?: unknown,
  ) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${who.token}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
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

  it('records an event for its own physician', async () => {
    const { status, body } = await request(alice, 'POST', '/data/pilot_metric_events', {
      physician_id: alice.id,
      event: 'note_approved',
      note_id: randomUUID(),
      chars: 812,
      retained_ratio: 0.91,
    });
    assert.equal(status, 201, JSON.stringify(body));
  });

  it('refuses an event claiming to be someone else', async () => {
    const { status } = await request(bob, 'POST', '/data/pilot_metric_events', {
      physician_id: alice.id,
      event: 'note_approved',
    });
    // The WITH CHECK policy: bob cannot write rows into alice's usage history.
    assert.ok(status === 403 || status === 401, `expected refusal, got ${status}`);
  });

  it('does not show one physician another physician usage', async () => {
    const { status, body } = await request(
      bob,
      'GET',
      `/data/pilot_metric_events?physician_id=eq.${alice.id}&select=*`,
    );
    assert.equal(status, 200);
    assert.deepEqual(body, [], 'bob can read alice metric events');
  });

  it('is append-only in effect: updates and deletes touch nothing', async () => {
    // The registry has no update or delete for this table, which the route
    // resolves to a scope of FALSE — PostgREST-style, the request "succeeds"
    // against zero rows rather than 403ing. So the assertion is on the OUTCOME:
    // the row must come back untouched, ratio intact, after both attempts. A
    // status check alone would have blessed a route that quietly updated
    // everything, and the first version of this test got the semantics wrong
    // in the opposite direction by expecting a refusal.
    const created = await request(alice, 'POST', '/data/pilot_metric_events', {
      physician_id: alice.id,
      event: 'note_approved',
      retained_ratio: 0.25,
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const row = (Array.isArray(created.body) ? created.body[0] : created.body) as { id: string };

    const patch = await request(alice, 'PATCH', `/data/pilot_metric_events?id=eq.${row.id}`, {
      retained_ratio: 1,
    });
    assert.deepEqual(patch.body, [], 'update matched a row on an append-only table');

    const del = await request(alice, 'DELETE', `/data/pilot_metric_events?id=eq.${row.id}`);
    assert.ok(del.status < 500, `delete errored: ${del.status}`);

    const after = await request(alice, 'GET', `/data/pilot_metric_events?id=eq.${row.id}&select=retained_ratio`);
    assert.equal(after.status, 200);
    const rows = after.body as Array<{ retained_ratio: string | number }>;
    assert.equal(rows.length, 1, 'the row was deleted from an append-only table');
    assert.equal(Number(rows[0]?.retained_ratio), 0.25, 'the ratio was rewritten on an append-only table');
  });

  it('refuses an event name outside the enum', async () => {
    const { status } = await request(alice, 'POST', '/data/pilot_metric_events', {
      physician_id: alice.id,
      event: 'note_aproved',
    });
    assert.ok(status >= 400, `typo'd event should be refused, got ${status}`);
  });

  // ---- problem reports (server/migrations/0030_problem_reports.sql) --------

  it('records a problem report: a kind from the list, the screen and the note', async () => {
    const noteId = randomUUID();
    const created = await request(alice, 'POST', '/data/pilot_metric_events', {
      physician_id: alice.id,
      event: 'problem_reported',
      problem_kind: 'draft_invented',
      problem_screen: 'note',
      note_id: noteId,
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const read = await request(alice, 'GET', `/data/pilot_metric_events?note_id=eq.${noteId}&select=event,problem_kind,problem_screen`);
    assert.deepEqual(read.body, [{ event: 'problem_reported', problem_kind: 'draft_invented', problem_screen: 'note' }]);
  });

  it('refuses a problem report without a kind, or a kind outside the list', async () => {
    const noKind = await request(alice, 'POST', '/data/pilot_metric_events', {
      physician_id: alice.id,
      event: 'problem_reported',
      problem_screen: 'scribe',
    });
    assert.ok(noKind.status >= 400, `a report with no kind was accepted: ${noKind.status}`);

    // A sentence is not a kind. The column is closed so a report can never
    // carry clinical text, whatever a client sends.
    const prose = await request(alice, 'POST', '/data/pilot_metric_events', {
      physician_id: alice.id,
      event: 'problem_reported',
      problem_kind: 'The draft said the patient has diabetes',
      problem_screen: 'note',
    });
    assert.ok(prose.status >= 400, `free text was accepted as a kind: ${prose.status}`);

    const noScreen = await request(alice, 'POST', '/data/pilot_metric_events', {
      physician_id: alice.id,
      event: 'problem_reported',
      problem_kind: 'too_slow',
    });
    assert.ok(noScreen.status >= 400, `a report with no screen was accepted: ${noScreen.status}`);
  });

  it('refuses a problem kind on any other event', async () => {
    const { status } = await request(alice, 'POST', '/data/pilot_metric_events', {
      physician_id: alice.id,
      event: 'note_approved',
      problem_kind: 'too_slow',
      problem_screen: 'note',
    });
    assert.ok(status >= 400, `a kind on note_approved was accepted: ${status}`);
  });

  it('does not show one physician another physician problem reports', async () => {
    const created = await request(alice, 'POST', '/data/pilot_metric_events', {
      physician_id: alice.id,
      event: 'problem_reported',
      problem_kind: 'hard_to_use',
      problem_screen: 'scribe',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const { body } = await request(bob, 'GET', `/data/pilot_metric_events?event=eq.problem_reported&physician_id=eq.${alice.id}&select=id`);
    assert.deepEqual(body, []);
  });
});
