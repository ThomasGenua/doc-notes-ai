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
    await new Promise<void>((resolve) => server?.close(() => resolve()));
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

  it('records the written notice, keeps recording permission separate and withdraws both scopes', async () => {
    const endpoint = `/patients/${patientId}/ai-consent`;
    const { patientConsentRefusal } = await import('./consent.js');
    const actor = { userId: physicianId, email: 'consent@test.local' };
    const written = await (await call('/ai/boundary?purpose=written-note')).json() as {
      consentKind: string; consentNoticeVersion: string; consentNotice: string;
    };
    const grant = { action: 'granted', expectedKind: written.consentKind, expectedNoticeVersion: written.consentNoticeVersion };
    const post = (body: object) => call(endpoint, { method: 'POST', body: JSON.stringify(body) });
    assert.equal((await post(grant)).status, 409); // Written version on a recording request.
    const response = await post({ ...grant, purpose: 'written-note' });
    assert.equal(response.status, 201);
    const event = await response.json() as { notice_text: string; notice_version: string; consent_kind: string };
    assert.equal(event.notice_text, written.consentNotice);
    assert.match(event.notice_text, /this note's content/);
    assert.doesNotMatch(event.notice_text, /record this encounter|patient's voice/i);
    assert.equal(event.notice_version, written.consentNoticeVersion);
    assert.equal(event.consent_kind, written.consentKind);
    assert.equal(await patientConsentRefusal(actor, patientId, 'written-note'), null);
    assert.equal(await patientConsentRefusal(actor, patientId, 'note-content'), null);
    assert.ok(await patientConsentRefusal(actor, patientId, 'recording'));
    assert.equal(((await (await call(endpoint)).json()) as { recordingActive: boolean }).recordingActive, false);
    const cache = await db.withoutActor(tx => tx.query('SELECT ai_processing_consented_at FROM patients WHERE id = $1', [patientId]));
    assert.equal(cache.rows[0].ai_processing_consented_at, null);

    const recording = await (await call('/ai/boundary')).json() as { consentNoticeVersion: string };
    assert.equal((await post({ ...grant, expectedNoticeVersion: recording.consentNoticeVersion })).status, 201);
    assert.equal((await post({ ...grant, purpose: 'written-note' })).status, 201);
    assert.equal(await patientConsentRefusal(actor, patientId, 'recording'), null);
    assert.equal(((await (await call(endpoint)).json()) as { recordingActive: boolean }).recordingActive, true);
    assert.equal((await post({ action: 'withdrawn' })).status, 201);
    for (const scope of ['written-note', 'recording', 'note-content'] as const) {
      assert.match(await patientConsentRefusal(actor, patientId, scope) ?? '', /withdrew consent/);
    }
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
