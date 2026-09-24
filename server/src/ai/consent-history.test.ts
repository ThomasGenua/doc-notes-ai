import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

process.env.DATABASE_URL ??= 'postgres://gptdoc_api@localhost:5432/gptdoc';
process.env.JWT_SIGNING_KEY ??= 'test-signing-key-that-is-long-enough';
process.env.CORS_ORIGINS ??= 'http://localhost:5173';

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.DATABASE_ADMIN_URL);

describe('append-only patient AI consent', { skip: !HAS_DB }, () => {
  let server: Server;
  let baseUrl = '';
  let physicianId = '';
  let patientId = '';
  let token = '';
  let db: typeof import('../db.js');

  before(async () => {
    const { buildApp } = await import('../app.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    db = await import('../db.js');
    physicianId = randomUUID();
    patientId = randomUUID();
    const email = `consent-history-${physicianId}@test.local`;

    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`,
        [physicianId, email],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Consent', 'History')`,
        [patientId, physicianId],
      );
    });
    token = await issueAccessToken({ userId: physicianId, email });

    server = createServer(buildApp());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  after(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await db?.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.patient_ai_consent_events WHERE physician_id = $1`, [physicianId]);
      await tx.query(`DELETE FROM public.patients WHERE id = $1`, [patientId]);
      await tx.query(`DELETE FROM public.users WHERE id = $1`, [physicianId]);
    });
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  const call = (path: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        ...init.headers,
      },
    });

  it('records a canonical grant, then a withdrawal that immediately closes the AI gate', async () => {
    const boundaryResponse = await call('/ai/boundary');
    assert.equal(boundaryResponse.status, 200);
    const boundary = await boundaryResponse.json() as {
      consentKind: string;
      consentNoticeVersion: string;
      consentNotice: string;
    };

    const grant = await call(`/patients/${patientId}/ai-consent`, {
      method: 'POST',
      body: JSON.stringify({
        action: 'granted',
        expectedKind: boundary.consentKind,
        expectedNoticeVersion: boundary.consentNoticeVersion,
      }),
    });
    assert.equal(grant.status, 201);

    const active = await call(`/patients/${patientId}/ai-consent`);
    assert.equal(active.status, 200);
    const activeBody = await active.json() as { active: boolean; latest: { notice_text: string } };
    assert.equal(activeBody.active, true);
    assert.equal(activeBody.latest.notice_text, boundary.consentNotice);

    const cached = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query(
        `SELECT ai_processing_consented_at, ai_processing_consent_kind
           FROM public.patients WHERE id = $1`,
        [patientId],
      );
      return rows[0];
    });
    assert.ok(cached.ai_processing_consented_at);
    assert.equal(cached.ai_processing_consent_kind, boundary.consentKind);

    const withdraw = await call(`/patients/${patientId}/ai-consent`, {
      method: 'POST',
      body: JSON.stringify({ action: 'withdrawn' }),
    });
    assert.equal(withdraw.status, 201);

    const status = await call(`/patients/${patientId}/ai-consent`);
    const statusBody = await status.json() as { active: boolean; history: unknown[] };
    assert.equal(statusBody.active, false);
    assert.equal(statusBody.history.length, 2);

    const { patientConsentRefusal } = await import('./consent.js');
    const refusal = await patientConsentRefusal(
      { userId: physicianId, email: 'consent@test.local' },
      patientId,
    );
    assert.match(refusal ?? '', /withdrew consent/);

    const cacheAfterWithdrawal = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query(
        `SELECT ai_processing_consented_at, ai_processing_consent_kind
           FROM public.patients WHERE id = $1`,
        [patientId],
      );
      return rows[0];
    });
    assert.equal(cacheAfterWithdrawal.ai_processing_consented_at, null);
    assert.equal(cacheAfterWithdrawal.ai_processing_consent_kind, null);
  });

  it('refuses a stale or invented notice version', async () => {
    const response = await call(`/patients/${patientId}/ai-consent`, {
      method: 'POST',
      body: JSON.stringify({
        action: 'granted',
        expectedKind: 'cross-border',
        expectedNoticeVersion: 'old-copy',
      }),
    });
    assert.equal(response.status, 409);
  });
});
