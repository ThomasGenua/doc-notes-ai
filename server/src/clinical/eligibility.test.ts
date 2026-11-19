import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * /clinical/verify-eligibility must never answer "success" for coverage this
 * server did not actually receive. It used to fabricate copays, deductibles
 * and a random group number and return `success: true`; that mock is removed.
 * With no clearinghouse configured the route refuses (503, status 'unknown'),
 * and it never returns `success: true` or any fabricated benefit field.
 *
 * Requires a database, gated like the fax/disclosure suites.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('eligibility verification is honest', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let token = '';
  let physicianId = '';
  let db: typeof import('../db.js');

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    const { issueAccessToken } = await import('../auth/tokens.js');

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    physicianId = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
        [physicianId, `elig-${physicianId}@test.local`],
      );
      await tx.query(
        `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status)
         VALUES ($1, 'pro_monthly', 'active') ON CONFLICT (user_id) DO NOTHING`,
        [physicianId],
      );
    });
    token = await issueAccessToken({ userId: physicianId, email: `elig-${physicianId}@test.local` });
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool?.end();
  });

  const verify = (body: Record<string, unknown> = {}) =>
    fetch(`${baseUrl}/clinical/verify-eligibility`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ payerId: 'BCBS', memberId: 'M123', ...body }),
    });

  it('refuses with 503 and no fabricated coverage when no clearinghouse is configured', async () => {
    // ELIGIBILITY_CLEARINGHOUSE_URL is unset in the test environment.
    const res = await verify();
    assert.equal(res.status, 503);

    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.success, false);
    assert.equal(body.status, 'unknown');
    assert.match(String(body.error), /not? configured/i);

    // The fabricated fields the old mock produced must be gone entirely.
    for (const key of ['copay', 'deductible', 'coinsurance', 'groupNumber', 'planName', 'outOfPocketMax', 'priorAuthRequired']) {
      assert.ok(!(key in body), `response still fabricates ${key}`);
    }
  });

  it('validates its input before answering anything', async () => {
    const res = await verify({ payerId: '', memberId: '' });
    assert.equal(res.status, 400);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.success, false);
  });

  it('refuses the unauthenticated', async () => {
    const res = await fetch(`${baseUrl}/clinical/verify-eligibility`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payerId: 'BCBS', memberId: 'M123' }),
    });
    assert.equal(res.status, 401);
  });
});
