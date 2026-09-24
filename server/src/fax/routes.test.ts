import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { FaxProvider } from './provider.js';

/**
 * The /fax/send refusals that happen BEFORE any disclosure is attempted:
 * no configured provider (queued + 503, never success), malformed input,
 * missing auth. Everything that records a disclosure — the ordering proof,
 * the provider-failure ledger, the audit-sabotage refusal — lives in
 * ai/disclosure.test.ts instead, because that file sabotages
 * log_phi_disclosure database-wide and node:test runs files concurrently;
 * a disclosure-recording test here could find the function broken
 * mid-assertion. Same reasoning that placed the transcription cases there.
 *
 * Requires a database, gated like disclosure.test.ts.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('outbound fax refusals', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let token = '';
  let physicianId = '';
  let patientId = '';
  let db: typeof import('../db.js');
  let routes: typeof import('./routes.js');

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    routes = await import('./routes.js');
    const { issueAccessToken } = await import('../auth/tokens.js');

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    physicianId = randomUUID();
    patientId = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
        [physicianId, `fax-${physicianId}@test.local`],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Fax', 'Testpatient')`,
        [patientId, physicianId],
      );
    });
    token = await issueAccessToken({ userId: physicianId, email: `fax-${physicianId}@test.local` });
  });

  after(async () => {
    routes?.setFaxProviderForTests(undefined);
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool?.end();
  });

  afterEach(() => {
    // Every test says which wire it wants; none inherits the last one's.
    routes.setFaxProviderForTests(undefined);
  });

  const send = (body: Record<string, unknown>) =>
    fetch(`${baseUrl}/fax/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        recipientName: 'Dr. Specialist',
        recipientFax: '(416) 555-0000',
        subject: 'Referral',
        contentText: 'Dear colleague, please assess.',
        documentKind: 'referral',
        ...body,
      }),
    });

  async function jobRow(id: string): Promise<{ status: string; recipient_fax: string }> {
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ status: string; recipient_fax: string }>(
        `SELECT status, recipient_fax FROM public.fax_jobs WHERE id = $1`,
        [id],
      );
      return rows[0]!;
    });
  }

  async function faxDisclosureCount(): Promise<number> {
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.audit_logs
          WHERE physician_id = $1 AND action = 'disclose' AND table_name LIKE 'fax:%'`,
        [physicianId],
      );
      return Number(rows[0]?.n ?? 0);
    });
  }

  it('queues the job and answers 503 when no provider is configured', async () => {
    routes.setFaxProviderForTests(null);
    const before = await faxDisclosureCount();

    const res = await send({ patientId });
    assert.equal(res.status, 503);
    const body = (await res.json()) as { jobId: string; status: string; error: string };
    assert.equal(body.status, 'queued');
    assert.match(body.error, /queued, not sent/);

    // The row is the honest state: queued with the normalized number, and
    // nothing was disclosed because nothing left.
    const row = await jobRow(body.jobId);
    assert.equal(row.status, 'queued');
    assert.equal(row.recipient_fax, '4165550000');
    assert.equal(await faxDisclosureCount(), before);
  });

  it('refuses a number a fax switch cannot dial, before any row exists', async () => {
    const wire: FaxProvider = {
      name: 'test-wire',
      send: async () => {
        throw new Error('must not be called');
      },
    };
    routes.setFaxProviderForTests(wire);
    const res = await send({ recipientFax: '555-0000' });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /10-digit/);
  });

  it('refuses an empty document', async () => {
    const res = await send({ contentText: '   ' });
    assert.equal(res.status, 400);
  });

  it('refuses a documentKind it does not know', async () => {
    const res = await send({ documentKind: 'meme' });
    assert.equal(res.status, 400);
  });

  it('refuses the unauthenticated', async () => {
    const res = await fetch(`${baseUrl}/fax/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 401);
  });
});

