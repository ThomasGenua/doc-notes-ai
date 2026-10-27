import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * Saved searches through the HTTP API.
 *
 * Worth testing rather than assuming, because this table is the first PHI table
 * added since the audit trigger was attached by name in 20260728190000 that
 * carries NO patient_id column. audit_phi_change() reads the row as jsonb and
 * pulls `->>'patient_id'`, which yields NULL for a missing column rather than
 * raising — but "should be fine by inspection" is exactly how the pgx_panels
 * foreign key shipped.
 *
 * Requires a database, gated like the other database tests.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('saved_searches', { skip: !HAS_DB }, () => {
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
      const email = `search-${id}@test.local`;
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
      await tx.query(`DELETE FROM public.saved_searches WHERE physician_id = ANY($1)`, [
        [alice.id, bob.id],
      ]);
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

  it('saves a search', async () => {
    const res = await call(alice.token, '/data/saved_searches', {
      method: 'POST',
      body: JSON.stringify({ physician_id: alice.id, query: 'Okonkwo', use_count: 1 }),
    });
    assert.equal(res.status, 201);
  });

  it('does not show one clinician the patients another looks up', async () => {
    // The reason this table is physician-scoped with no practice arm: which
    // patients someone searches for most is a personal working list.
    const res = await call(bob.token, '/data/saved_searches?select=*');
    assert.deepEqual(await res.json(), []);
  });

  it('refuses a duplicate query, so a repeated import cannot fan out rows', async () => {
    const res = await call(alice.token, '/data/saved_searches', {
      method: 'POST',
      body: JSON.stringify({ physician_id: alice.id, query: 'Okonkwo', use_count: 5 }),
    });
    assert.equal(res.status, 409);
  });

  it('writes an audit row despite the table having no patient_id column', async () => {
    // audit_phi_change() resolves the patient from the row's own patient_id and
    // the custodian from physician_id. With no patient_id column the first is
    // NULL, which must produce a row attributed to the clinician rather than
    // an error or a skipped audit.
    const audited = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string; patient_id: string | null }>(
        `SELECT count(*)::text AS n, max(patient_id::text) AS patient_id
           FROM public.audit_logs
          WHERE physician_id = $1 AND table_name = 'saved_searches'`,
        [alice.id],
      );
      return rows[0]!;
    });

    assert.ok(Number(audited.n) > 0, 'saving a search must be audited');
    assert.equal(audited.patient_id, null, 'with no patient column the row names no patient');
  });
});
