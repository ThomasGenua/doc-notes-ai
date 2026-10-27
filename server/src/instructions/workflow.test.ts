import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { Instruction } from './service.js';

describe('durable instruction workflow', { skip: !process.env.DATABASE_URL }, () => {
  let app: Server, gateway: Server, base = '', requests = 0;
  let db: typeof import('../db.js'), service: typeof import('./service.js');
  const alice = { userId: randomUUID(), email: 'instruction-alice-' + randomUUID() + '@example.test' };
  const bob = { userId: randomUUID(), email: 'instruction-bob-' + randomUUID() + '@example.test' };
  const patient = randomUUID(), otherPatient = randomUUID();
  let aliceToken = '', bobToken = '';
  let beforeResponse: (() => Promise<void>) | null = null;
  const call = (action: string, body: unknown, token = aliceToken) => fetch(base + action, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
  const consent = async (id: string, action = 'granted') => {
    const { AI_CONSENT_NOTICE_VERSION } = await import('../ai/consent-copy.js');
    const res = await call('/patients/' + id + '/ai-consent', { action, expectedKind: 'cross-border', expectedNoticeVersion: AI_CONSENT_NOTICE_VERSION });
    assert.equal(res.status, 201);
  };
  before(async () => {
    gateway = createServer((req, res) => { req.resume(); req.on('end', async () => {
      requests++; const callback = beforeResponse; beforeResponse = null; await callback?.();
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content: 'Traduction fictive — 5 mg.' } }] }));
    }); });
    await new Promise<void>(r => gateway.listen(0, '127.0.0.1', r));
    process.env.AI_GATEWAY_URL = `http://127.0.0.1:${(gateway.address() as { port: number }).port}/v1/chat/completions`;
    process.env.AI_GATEWAY_API_KEY = 'synthetic-only';
    process.env.RATE_LIMIT_MAX_PER_MINUTE = '5000';
    db = await import('../db.js'); service = await import('./service.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    const { buildApp } = await import('../app.js');
    await db.withoutActor(async tx => {
      for (const actor of [alice, bob]) await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES ($1,$2,now())', [actor.userId, actor.email]);
      // Clinical routes require an active subscription (#252).
      for (const actor of [alice, bob]) await tx.query("INSERT INTO public.gptdoc_subscriptions(user_id,plan_key,status) VALUES ($1,'pro_monthly','active')", [actor.userId]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES ($1,$2,'Synthetic','Alice'),($3,$4,'Synthetic','Bob')", [patient, alice.userId, otherPatient, bob.userId]);
    });
    aliceToken = await issueAccessToken(alice); bobToken = await issueAccessToken(bob);
    app = createServer(buildApp()); await new Promise<void>(r => app.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
    await consent(patient);
  });
  after(async () => { if (app) await new Promise<void>(r => app.close(() => r())); if (gateway) await new Promise<void>(r => gateway.close(() => r())); await db?.pool.end(); if (db?.adminPool !== db?.pool) await db?.adminPool.end(); });
  const enqueue = (extra = {}) => ({ patientId: patient, sourceText: 'Synthetic original — 5 mg.', targetLanguage: 'fr', idempotencyKey: randomUUID(), aiConsent: true, ...extra });
  const get = async (id: string): Promise<Instruction> => {
    const rows = await (await call('/instructions/list', { patientId: patient })).json() as Instruction[];
    const row = rows.find(r => r.id === id); assert.ok(row); return row;
  };

  it('deduplicates concurrent identical submissions and rejects a reused key with changed content', async () => {
    const body = enqueue();
    const results = await Promise.all([call('/instructions/enqueue', body), call('/instructions/enqueue', body)]);
    assert.deepEqual(results.map(r => r.status), [202, 202]);
    const [a, b] = await Promise.all(results.map(r => r.json())) as Array<{ id: string }>;
    assert.equal(a!.id, b!.id);
    assert.equal((await call('/instructions/enqueue', { ...body, sourceText: 'Different' })).status, 409);
    assert.equal(requests, 0);
    await service.processNextInstruction();
    assert.equal((await get(a!.id)).job_status, 'completed');
    assert.equal(requests, 1);
  });

  it('requires exact-content review on the server and prevents raw table writes', async () => {
    const { id } = await (await call('/instructions/enqueue', enqueue())).json() as { id: string };
    await service.processNextInstruction();
    const row = await get(id);
    assert.equal((await call('/instructions/release', { id, contentHash: row.content_hash })).status, 409);
    assert.equal((await call('/instructions/print', { id, contentHash: row.content_hash })).status, 409);
    const raw = await fetch(base + '/data/patient_instructions?id=eq.' + id, { method: 'PATCH', headers: { Authorization: 'Bearer ' + aliceToken, 'Content-Type': 'application/json' }, body: '{"released_to_patient":true}' });
    assert.equal(raw.status, 403);
    assert.equal((await call('/instructions/review', { id, contentHash: row.content_hash, attested: true })).status, 200);
    assert.ok((await get(id)).reviewed_at);
    assert.equal((await call('/instructions/release', { id, contentHash: row.content_hash })).status, 200);
    assert.equal((await get(id)).released_to_patient, true);
    // A server-side edit invalidates the attestation and un-releases atomically.
    await db.withActor(alice, tx => tx.query('UPDATE public.patient_instructions SET translated_text=$2 WHERE id=$1', [id, 'Changed translation']));
    const changed = await get(id);
    assert.notEqual(changed.content_hash, row.content_hash); assert.equal(changed.reviewed_at, null); assert.equal(changed.released_to_patient, false);
    assert.equal((await call('/instructions/release', { id, contentHash: row.content_hash })).status, 409);
    assert.equal((await call('/instructions/release', { id, contentHash: changed.content_hash })).status, 409);
    await assert.rejects(db.withActor(alice, tx => tx.query('UPDATE public.patient_instructions SET released_to_patient=true WHERE id=$1', [id])), /Review this exact version/);
  });

  it('isolates patients, jobs, review records and prior-auth calls', async () => {
    assert.equal((await call('/instructions/enqueue', enqueue({ patientId: otherPatient }))).status, 403);
    assert.equal((await call('/instructions/enqueue', enqueue(), bobToken)).status, 403);
    assert.equal((await call('/instructions/enqueue', enqueue({ aiConsent: false }))).status, 403);
    const { id } = await (await call('/instructions/enqueue', enqueue())).json() as { id: string };
    assert.equal((await call('/instructions/review', { id, contentHash: 'x', attested: true }, bobToken)).status, 404);
    const listing = await (await call('/instructions/list', { patientId: patient }, bobToken)).json(); assert.deepEqual(listing, []);
    const beforeCount = requests;
    const body = { patientName: 'Synthetic', medicationName: 'Documented drug', diagnosisCode: 'test' };
    assert.equal((await call('/ai/prior-auth-letter', body)).status, 403);
    assert.equal((await call('/ai/prior-auth-letter', { ...body, aiConsent: true })).status, 403);
    assert.equal((await call('/ai/prior-auth-letter', { ...body, aiConsent: true, patientId: otherPatient })).status, 403);
    assert.equal(requests, beforeCount);
    assert.equal((await call('/ai/prior-auth-letter', { ...body, aiConsent: true, patientId: patient })).status, 200);
    await service.processNextInstruction();
  });

  it('rechecks withdrawn consent before a queued job transmits, then safely retries the same row', async () => {
    const { id } = await (await call('/instructions/enqueue', enqueue())).json() as { id: string };
    await consent(patient, 'withdrawn'); const beforeCount = requests;
    await service.processNextInstruction(); assert.equal(requests, beforeCount);
    let row = await get(id); assert.equal(row.job_status, 'failed');
    assert.equal((await call('/instructions/retry', { id, contentHash: row.content_hash, aiConsent: true })).status, 403);
    await consent(patient);
    assert.equal((await call('/instructions/retry', { id, contentHash: row.content_hash, aiConsent: true })).status, 202);
    await service.processNextInstruction(); row = await get(id); assert.equal(row.job_status, 'completed');
    assert.equal((await call('/instructions/retry', { id, contentHash: row.content_hash, aiConsent: true })).status, 409);
  });

  it('marks interrupted leases failed without automatically resending data', async () => {
    const { id } = await (await call('/instructions/enqueue', enqueue())).json() as { id: string };
    await db.withActor(alice, tx => tx.query("UPDATE public.instruction_translation_jobs SET status='running',lease_until=now()-interval '1 minute',lease_token=gen_random_uuid() WHERE instruction_id=$1", [id]));
    const beforeCount = requests; await service.processNextInstruction(); assert.equal(requests, beforeCount);
    const row = await get(id); assert.equal(row.job_status, 'failed'); assert.equal(row.job_error, 'interrupted');
  });

  it('never attaches a late result to instructions changed while the gateway was working', async () => {
    const { id } = await (await call('/instructions/enqueue', enqueue())).json() as { id: string };
    beforeResponse = async () => { await db.withActor(alice, tx => tx.query('UPDATE public.patient_instructions SET source_text=$2 WHERE id=$1', [id, 'Changed synthetic original'])); };
    await service.processNextInstruction();
    const row = await get(id);
    assert.equal(row.job_status, 'failed'); assert.equal(row.job_error, 'content_changed');
    assert.equal(row.translated_text, null); assert.equal(row.source_text, 'Changed synthetic original');
  });

  it('keeps every release cycle in append-only history without duplicating the same review', async () => {
    const { id } = await (await call('/instructions/enqueue', enqueue())).json() as { id: string };
    await service.processNextInstruction(); const row = await get(id);
    for (const action of ['review', 'review', 'release', 'unrelease', 'release']) {
      assert.equal((await call('/instructions/' + action, { id, contentHash: row.content_hash, attested: true })).status, 200);
    }
    const history = await db.withActor(alice, tx => tx.query<{ action: string }>('SELECT action FROM public.patient_instruction_reviews WHERE instruction_id=$1 ORDER BY occurred_at', [id]));
    assert.deepEqual(history.rows.map(item => item.action), ['reviewed', 'released', 'unreleased', 'released']);
  });

  it('preserves edited versions, rejects stale edits, and requires new review after correction', async () => {
    const { id } = await (await call('/instructions/enqueue', enqueue())).json() as { id: string };
    let row = await get(id);
    const correction = { id, contentHash: row.content_hash, sourceText: 'Corrected fictional 5 mg.', translatedText: 'Correction fictive 5 mg.', reason: 'Synthetic correction', translationAligned: true };
    assert.equal((await call('/instructions/edit', correction)).status, 409); // active job
    await service.processNextInstruction(); row = await get(id); correction.contentHash = row.content_hash;
    assert.equal((await call('/instructions/edit', correction, bobToken)).status, 404);
    await call('/instructions/review', { id, contentHash: row.content_hash, attested: true });
    await call('/instructions/release', { id, contentHash: row.content_hash });
    assert.equal((await call('/instructions/edit', correction)).status, 409);
    await call('/instructions/unrelease', { id, contentHash: row.content_hash });
    assert.equal((await call('/instructions/edit', { ...correction, translationAligned: false })).status, 400);
    assert.equal((await call('/instructions/edit', correction)).status, 200);
    const changed = await get(id);
    assert.equal(changed.reviewed_at, null); assert.notEqual(changed.content_hash, row.content_hash);
    assert.equal((await call('/instructions/edit', correction)).status, 409);
    assert.equal((await call('/instructions/release', { id, contentHash: changed.content_hash })).status, 409);
    const history = await (await call('/instructions/history', { id })).json() as { rows: Array<{ source_text: string; change_reason: string }>; hasMore: boolean };
    assert.equal(history.rows[0]?.source_text, correction.sourceText);
    assert.equal(history.rows[0]?.change_reason, correction.reason);
    assert.ok(history.rows.some(version => version.source_text === row.source_text));
    assert.equal((await call('/instructions/history', { id }, bobToken)).status, 404);
  });

  it('recovers server drafts with idempotent saves and rejects stale tabs and wrong charts', async () => {
    const body = { patientId: patient, sourceText: 'Unsent fictional text', targetLanguage: 'ja', expectedVersion: 0, mutationId: randomUUID() };
    assert.equal((await call('/instructions/draft-load', { patientId: patient }, bobToken)).status, 404);
    assert.equal((await call('/instructions/draft-save', { ...body, targetLanguage: '' })).status, 400);
    const first = await call('/instructions/draft-save', body); assert.equal(first.status, 200);
    const draft = await first.json() as { id: string; version: number; request_key: string };
    const replay = await (await call('/instructions/draft-save', body)).json() as typeof draft;
    assert.equal(replay.version, draft.version); assert.equal(replay.request_key, draft.request_key);
    assert.equal((await call('/instructions/draft-save', { ...body, sourceText: 'Different' })).status, 409);
    assert.equal((await call('/instructions/draft-save', { ...body, mutationId: randomUUID() })).status, 409);
    const loaded = await (await call('/instructions/draft-load', { patientId: patient })).json() as { source_text: string };
    assert.equal(loaded.source_text, body.sourceText);
    const submission = enqueue({ sourceText: body.sourceText, targetLanguage: 'ja', idempotencyKey: draft.request_key, draftId: draft.id, draftVersion: draft.version });
    const a = await (await call('/instructions/enqueue', submission)).json() as { id: string };
    const b = await (await call('/instructions/enqueue', submission)).json() as { id: string };
    assert.equal(a.id, b.id);
    const tombstone = await (await call('/instructions/draft-load', { patientId: patient })).json() as { state: string; source_text: string };
    assert.equal(tombstone.state, 'submitted'); assert.equal(tombstone.source_text, '');
    assert.equal((await call('/instructions/draft-save', { ...body, mutationId: randomUUID(), expectedVersion: draft.version })).status, 409);
    await service.processNextInstruction();
  });

  it('discard clears draft text and leaves a version tombstone against delayed autosaves', async () => {
    const loaded = await (await call('/instructions/draft-load', { patientId: patient })).json() as { version: number };
    const body = { patientId: patient, sourceText: 'Discardable fictional text', targetLanguage: 'fr', expectedVersion: loaded.version, mutationId: randomUUID() };
    const draft = await (await call('/instructions/draft-save', body)).json() as { version: number };
    const discard = { patientId: patient, expectedVersion: draft.version, mutationId: randomUUID() };
    assert.equal((await call('/instructions/draft-discard', discard)).status, 200);
    assert.equal((await call('/instructions/draft-discard', discard)).status, 200);
    const gone = await (await call('/instructions/draft-load', { patientId: patient })).json() as { state: string; source_text: string };
    assert.equal(gone.state, 'discarded'); assert.equal(gone.source_text, '');
    assert.equal((await call('/instructions/draft-save', { ...body, expectedVersion: draft.version, mutationId: randomUUID() })).status, 409);
  });
});
