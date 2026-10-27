import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { ParamBuilder } from './scopes.js';
import { scopeFor } from './policies.js';

/**
 * Nobody can be made someone else's colleague without an operator.
 *
 * Any account can create a practice and owns it. The membership INSERT policy
 * then let that owner add any account id, and clinician ids are public through
 * the care directory. A stranger could therefore enrol a listed clinician in
 * the stranger's practice and appear in the clinician's handoff colleague list
 * and coverage choices (0041, 0045). Migration 0047 limits API enrolment to
 * yourself, as owner, in a practice you created, and fixes a membership's
 * account and practice once written.
 *
 * Three layers, because each can be the only one in force: RLS as the API role
 * sees it, the app-layer registry evaluated with RLS out of the picture (a
 * deployment with ENFORCE_DATABASE_RLS=false relies on it alone), and the HTTP
 * route a browser actually calls. Each refusal is paired with the legitimate
 * version of the same write, so a rule that refused everything would fail too.
 *
 * Requires a database, gated like the other authz suites.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('practice enrolment needs an operator', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  let api: Server;
  let baseUrl = '';
  let strangerToken = '';

  /** Creates a practice of their own, then tries to enrol the clinician in it. */
  const stranger = { userId: randomUUID(), email: `pe-s-${randomUUID()}@test.local` };
  /** A listed clinician whose id the stranger read from the public directory. */
  const clinician = { userId: randomUUID(), email: `pe-c-${randomUUID()}@test.local` };
  /** The clinician's real colleague, added by an operator. */
  const colleague = { userId: randomUUID(), email: `pe-k-${randomUUID()}@test.local` };
  const strangerPractice = randomUUID();
  const clinicPractice = randomUUID();
  const strangerMembership = randomUUID();
  const extraPractices: string[] = [];

  const REFUSED = /row-level security|added by an operator|cannot be moved/;

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    db = await import('../db.js');
    const { buildApp } = await import('../app.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    await db.withoutActor(async (tx) => {
      for (const u of [stranger, clinician, colleague]) {
        await tx.query(`INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`, [u.userId, u.email]);
        // Clinical routes require an active subscription (#252).
        await tx.query(`INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status) VALUES ($1, 'pro_monthly', 'active')`, [u.userId]);
      }
      await tx.query(
        `INSERT INTO public.practices (id, name, created_by) VALUES ($1, 'Stranger Clinic', $2), ($3, 'Real Clinic', $4)`,
        [strangerPractice, stranger.userId, clinicPractice, clinician.userId],
      );
      await tx.query(
        `INSERT INTO public.practice_members (id, practice_id, user_id, role) VALUES ($1, $2, $3, 'owner')`,
        [strangerMembership, strangerPractice, stranger.userId],
      );
      // The operator path: no API actor, so this is the one way a colleague joins.
      await tx.query(
        `INSERT INTO public.practice_members (practice_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'provider')`,
        [clinicPractice, clinician.userId, colleague.userId],
      );
    });
    strangerToken = await issueAccessToken({ userId: stranger.userId, email: stranger.email });
    api = createServer(buildApp());
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    const practices = [strangerPractice, clinicPractice, ...extraPractices];
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.practice_members WHERE practice_id = ANY($1)`, [practices]);
      await tx.query(`DELETE FROM public.practices WHERE id = ANY($1)`, [practices]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1)`, [[stranger.userId, clinician.userId, colleague.userId]]);
    });
    if (api) await new Promise<void>((resolve) => api.close(() => resolve()));
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  const as = (actor: { userId: string; email: string }) =>
    (sql: string, params: unknown[] = []) =>
      db.withActor(actor, (tx) => tx.query(sql, params));

  const membershipsOf = async (userId: string) =>
    db.withoutActor(async (tx) =>
      (await tx.query<{ practice_id: string; role: string }>(
        `SELECT practice_id, role FROM public.practice_members WHERE user_id = $1 ORDER BY practice_id`,
        [userId],
      )).rows,
    );

  // ----------------------------------------------------------- database

  it('refuses an owner adding another account to their practice', async () => {
    await assert.rejects(
      as(stranger)(
        `INSERT INTO public.practice_members (practice_id, user_id, role) VALUES ($1, $2, 'provider')`,
        [strangerPractice, clinician.userId],
      ),
      REFUSED,
    );
    await assert.rejects(
      as(stranger)(
        `INSERT INTO public.practice_members (practice_id, user_id, role) VALUES ($1, $2, 'owner')`,
        [strangerPractice, clinician.userId],
      ),
      REFUSED,
    );
  });

  it('refuses re-pointing a membership at another account', async () => {
    // Two steps to the same result: hand your own row to the clinician, then
    // re-enrol yourself as the practice's creator.
    await assert.rejects(
      as(stranger)(`UPDATE public.practice_members SET user_id = $1 WHERE id = $2`, [clinician.userId, strangerMembership]),
      REFUSED,
    );
    await assert.rejects(
      as(stranger)(
        `INSERT INTO public.practice_members (id, practice_id, user_id, role) VALUES ($1, $2, $3, 'owner')
         ON CONFLICT (id) DO UPDATE SET user_id = EXCLUDED.user_id`,
        [strangerMembership, strangerPractice, clinician.userId],
      ),
      REFUSED,
    );
  });

  it('refuses moving a membership into another practice', async () => {
    await assert.rejects(
      as(stranger)(`UPDATE public.practice_members SET practice_id = $1 WHERE id = $2`, [clinicPractice, strangerMembership]),
      REFUSED,
    );
  });

  it('refuses re-pointing even on a connection that bypasses RLS', async () => {
    await assert.rejects(
      db.withoutActor((tx) =>
        tx.query(`UPDATE public.practice_members SET user_id = $1 WHERE id = $2`, [clinician.userId, strangerMembership])),
      /cannot be moved/,
    );
  });

  it('leaves the clinician with only the colleagues an operator added', async () => {
    assert.deepEqual(await membershipsOf(clinician.userId), [{ practice_id: clinicPractice, role: 'owner' }]);
    const { rows } = await as(clinician)(`SELECT user_id FROM public.task_handoff_members()`);
    assert.deepEqual(rows.map((r) => r.user_id), [colleague.userId]);
    const eligible = await as(stranger)(`SELECT public.task_handoff_eligible($1, $2) AS ok`, [strangerPractice, clinician.userId]);
    assert.equal(eligible.rows[0]!.ok, false);
  });

  it('still lets an owner change a colleague’s role and deactivate them', async () => {
    try {
      const promoted = await as(clinician)(
        `UPDATE public.practice_members SET role = 'admin' WHERE practice_id = $1 AND user_id = $2`,
        [clinicPractice, colleague.userId],
      );
      assert.equal(promoted.rowCount, 1);
      const removed = await as(clinician)(
        `UPDATE public.practice_members SET is_active = false WHERE practice_id = $1 AND user_id = $2`,
        [clinicPractice, colleague.userId],
      );
      assert.equal(removed.rowCount, 1);
    } finally {
      await db.withoutActor((tx) => tx.query(
        `UPDATE public.practice_members SET role = 'provider', is_active = true WHERE practice_id = $1 AND user_id = $2`,
        [clinicPractice, colleague.userId],
      ));
    }
  });

  it('still creates a practice with its owner membership', async () => {
    const { rows } = await as(stranger)(`SELECT id FROM public.create_practice('Second Stranger Clinic')`);
    extraPractices.push(rows[0]!.id);
    const mine = await membershipsOf(stranger.userId);
    assert.ok(mine.some((m) => m.practice_id === rows[0]!.id && m.role === 'owner'));
  });

  it('still lets an operator add and remove a colleague', async () => {
    await db.withoutActor(async (tx) => {
      const added = await tx.query(
        `INSERT INTO public.practice_members (practice_id, user_id, role) VALUES ($1, $2, 'staff')`,
        [strangerPractice, colleague.userId],
      );
      assert.equal(added.rowCount, 1);
      await tx.query(`DELETE FROM public.practice_members WHERE practice_id = $1 AND user_id = $2`, [strangerPractice, colleague.userId]);
    });
  });

  // ------------------------------------------------ app-layer registry

  /** The registry's insert predicate for one candidate row, with RLS bypassed. */
  const registryAdmits = async (actor: { userId: string; email: string }, row: { practice: string; user: string; role: string }) => {
    const p = new ParamBuilder();
    const candidate = `SELECT ${p.add(row.practice)}::uuid AS practice_id, ${p.add(row.user)}::uuid AS user_id, ${p.add(row.role)}::text AS role`;
    const scope = scopeFor('practice_members', 'insert', 'i', actor, p);
    return db.withoutActor(async (tx) =>
      (await tx.query<{ ok: boolean }>(`SELECT ${scope} AS ok FROM (${candidate}) i`, [...p.params])).rows[0]!.ok);
  };

  it('applies the same rule where RLS is not enforced', async () => {
    assert.equal(await registryAdmits(stranger, { practice: strangerPractice, user: clinician.userId, role: 'provider' }), false);
    assert.equal(await registryAdmits(stranger, { practice: clinicPractice, user: stranger.userId, role: 'owner' }), false,
      'self-enrolment as owner of a practice someone else created');
    assert.equal(await registryAdmits(stranger, { practice: strangerPractice, user: stranger.userId, role: 'owner' }), true);
  });

  // ------------------------------------------------------------- HTTP

  const send = (method: string, path: string, body: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${strangerToken}` },
      body: JSON.stringify(body),
    });

  it('refuses the same writes through the data API', async () => {
    const added = await send('POST', '/data/practice_members?select=*', {
      practice_id: strangerPractice, user_id: clinician.userId, role: 'provider',
    });
    assert.equal(added.status, 403, await added.text());
    const moved = await send('PATCH', `/data/practice_members?id=eq.${strangerMembership}`, { user_id: clinician.userId });
    assert.equal(moved.status, 403);
    assert.match(await moved.text(), /cannot be moved/);
    assert.deepEqual(await membershipsOf(clinician.userId), [{ practice_id: clinicPractice, role: 'owner' }]);
  });
});
