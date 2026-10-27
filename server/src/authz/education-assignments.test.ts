import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * Education assignments through the HTTP API.
 *
 * This table is scoped through the patient rather than by physician_id, which
 * is the first of the tables added on this branch to work that way — so the
 * isolation being asserted is "you cannot reach a row about someone else's
 * patient", not "you cannot reach someone else's row". Those are different
 * queries and only one of them is exercised by the other suites here.
 *
 * Requires a database, gated like the rest.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('education_assignments', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let alice: { id: string; token: string };
  let bob: { id: string; token: string };
  let alicePatient = '';
  let assignmentId = '';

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
      const email = `edu-${id}@test.local`;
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

    alicePatient = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Edu', 'Patient')`,
        [alicePatient, alice.id],
      );
    });
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.education_assignments WHERE patient_id = $1`, [alicePatient]);
      await tx.query(`DELETE FROM public.patients WHERE id = $1`, [alicePatient]);
    });
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool.end();
  });

  const call = (token: string, path: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(init.headers ?? {}),
      },
    });

  it('records a handout against the assigning clinician\'s patient', async () => {
    const res = await call(alice.token, '/data/education_assignments?select=*', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        patient_id: alicePatient,
        physician_id: alice.id,
        handout_title: 'Living with Type 2 Diabetes',
        handout_code: 'E11.9',
        language: 'English',
      }),
    });

    assert.equal(res.status, 201);
    const [row] = (await res.json()) as Array<{ id: string }>;
    assignmentId = row!.id;
  });

  it('hides it from a clinician who does not hold the chart', async () => {
    const res = await call(bob.token, '/data/education_assignments?select=*');
    assert.deepEqual(await res.json(), []);
  });

  it('does not let another clinician assign to a patient who is not theirs', async () => {
    // The insert check goes through the patient, so this is refused on the
    // basis of the chart rather than of the row's own physician_id.
    const res = await call(bob.token, '/data/education_assignments', {
      method: 'POST',
      body: JSON.stringify({
        patient_id: alicePatient,
        physician_id: bob.id,
        handout_title: 'Asthma Action Plan',
        language: 'English',
      }),
    });

    assert.equal(res.status, 403);
  });

  it('does not let another clinician mark it acknowledged', async () => {
    await call(bob.token, `/data/education_assignments?id=eq.${assignmentId}`, {
      method: 'PATCH',
      body: JSON.stringify({ acknowledged_at: new Date().toISOString() }),
    });

    const stored = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ acknowledged_at: string | null }>(
        `SELECT acknowledged_at FROM public.education_assignments WHERE id = $1`,
        [assignmentId],
      );
      return rows[0]!;
    });

    assert.equal(stored.acknowledged_at, null, 'an unrelated clinician must not acknowledge it');
  });

  it('writes an audit row naming the patient', async () => {
    // A handout paired with an ICD-10 code is health information about a named
    // person, so it belongs in the trail.
    const audited = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.audit_logs
          WHERE table_name = 'education_assignments' AND patient_id = $1`,
        [alicePatient],
      );
      return Number(rows[0]?.n ?? 0);
    });

    assert.ok(audited > 0, 'assigning a handout must be audited against the patient');
  });
});
