import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { RecordingObjectStore } from './recording-object-store.js';

describe('durable recording reservations under real RLS', { skip: !process.env.DATABASE_ADMIN_URL }, () => {
  let db: typeof import('../db.js');
  let action: typeof import('./recording-uploads.js').recordingUploadAction;
  let purge: typeof import('./recording-uploads.js').purgeRecordingUploads;
  const owner = randomUUID(), otherId = randomUUID(), patientId = randomUUID();
  const actor = { userId: owner, email: `audio-${owner}@test.local` }, other = { userId: otherId, email: `audio-${otherId}@test.local` };
  const objects = new Map<string, { bytes: number; checksum: string; encrypted: boolean }>();
  let signCalls = 0, failDelete = false;
  const store: RecordingObjectStore = {
    async sign() { signCalls++; return { url: 'https://synthetic.invalid/upload', headers: {} }; },
    async inspect(key) { return objects.get(key) ?? null; },
    async remove(key) { if (failDelete) throw new Error('synthetic outage'); objects.delete(key); },
  };
  type Receipt = { uploadId: string; key: string; keys: string[]; verified: boolean };
  const reserve = (recordingId: string, extra: Record<string, unknown> = {}) => action(actor, 'reserve', {
    recordingId, priorKeys: [], sha256: 'a'.repeat(64), byteSize: 32044, durationSeconds: 1, ...extra,
  }, store) as Promise<Receipt>;
  const complete = (recordingId: string, receipt: Receipt) => action(actor, 'complete', { recordingId, uploadId: receipt.uploadId }, store) as Promise<Receipt>;
  const recover = (recordingId: string, keys: string[]) => action(actor, 'reconcile', { recordingId, patientId, expectedKeys: keys }, store);
  const land = (receipt: Receipt) => objects.set(receipt.key, { bytes: 32044, checksum: Buffer.from('a'.repeat(64), 'hex').toString('base64'), encrypted: true });
  const create = async () => {
    const id = randomUUID();
    await db.withActor(actor, tx => tx.query('INSERT INTO public.encounter_recordings(id,physician_id,patient_id) VALUES($1,$2,$3)', [id, owner, patientId]));
    return id;
  };
  const row = async (id: string) => (await db.withActor(actor, tx => tx.query('SELECT segment_keys,status,duration_seconds FROM public.encounter_recordings WHERE id=$1', [id]))).rows[0];
  const uploadState = async (id: string) => (await db.withoutActor(tx => tx.query('SELECT state FROM public.recording_upload_reservations WHERE id=$1', [id]))).rows[0]?.state;
  const expireSignature = (id: string) => db.withoutActor(tx => tx.query("UPDATE public.recording_upload_reservations SET signed_until=now()-interval '2 minutes' WHERE id=$1", [id]));
  const retryCleanup = (id: string) => db.withoutActor(tx => tx.query("UPDATE public.recording_upload_reservations SET last_cleanup_at=now()-interval '2 hours' WHERE id=$1", [id]));
  before(async () => {
    db = await import('../db.js'); ({ recordingUploadAction: action, purgeRecordingUploads: purge } = await import('./recording-uploads.js'));
    await db.withoutActor(async tx => {
      await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now()),($3,$4,now())', [owner, actor.email, otherId, other.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Audio')", [patientId, owner]);
    });
  });
  after(async () => {
    if (!db) return;
    await db.withoutActor(async tx => {
      await tx.query("SELECT set_config('app.allow_destructive_purge','on',true)");
      await tx.query('DELETE FROM public.scribe_workspaces WHERE physician_id=$1', [owner]);
      await tx.query('DELETE FROM public.patient_notes WHERE physician_id=$1', [owner]);
      await tx.query('DELETE FROM public.recording_upload_reservations WHERE physician_id=ANY($1::uuid[])', [[owner, otherId]]);
      await tx.query('DELETE FROM public.encounter_recordings WHERE physician_id=ANY($1::uuid[])', [[owner, otherId]]);
      await tx.query('DELETE FROM public.patients WHERE id=$1', [patientId]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[owner, otherId]]);
    });
    await db.pool.end();
    if (db.adminPool !== db.pool) await db.adminPool.end();
  });
  it('commits a recoverable pointer before signing and reuses one immutable position', async () => {
    const recordingId = await create(), receipt = await reserve(recordingId);
    assert.equal(await uploadState(receipt.uploadId), 'pending');
    assert.deepEqual((await row(recordingId)).segment_keys, [receipt.key]);
    assert.equal(objects.has(receipt.key), false);
    const replay = await reserve(recordingId);
    assert.equal(replay.uploadId, receipt.uploadId); assert.equal(replay.key, receipt.key);
    assert.equal((await db.withActor(actor, tx => tx.query('SELECT id FROM public.recording_upload_reservations WHERE recording_id=$1', [recordingId]))).rowCount, 1);
    assert.ok(signCalls >= 2);
  });
  it('rejects other clinicians at both API and RLS boundaries', async () => {
    const recordingId = await create(), receipt = await reserve(recordingId);
    await assert.rejects(action(other, 'complete', { recordingId, uploadId: receipt.uploadId }, store), { status: 404 });
    assert.equal((await db.withActor(other, tx => tx.query('SELECT id FROM public.recording_upload_reservations WHERE id=$1', [receipt.uploadId]))).rowCount, 0);
    await assert.rejects(action(actor, 'reconcile', { recordingId, patientId: randomUUID(), expectedKeys: receipt.keys }, store), { status: 409 });
  });
  it('rejects different bytes and competing writers at the same position', async () => {
    const recordingId = await create();
    const results = await Promise.allSettled([reserve(recordingId), reserve(recordingId, { sha256: 'b'.repeat(64) })]);
    assert.equal(results.filter(value => value.status === 'fulfilled').length, 1);
    const refusal = results.find(value => value.status === 'rejected') as PromiseRejectedResult;
    assert.equal(refusal.reason.status, 409);
    assert.equal((await row(recordingId)).segment_keys.length, 1);
  });
  it('reconciles an uploaded object after PUT/complete acknowledgement and tab memory are lost', async () => {
    const recordingId = await create(), receipt = await reserve(recordingId); land(receipt);
    assert.deepEqual(await recover(recordingId, receipt.keys), { keys: receipt.keys, verified: true });
    assert.equal(await uploadState(receipt.uploadId), 'verified');
    assert.equal((await complete(recordingId, receipt)).verified, true);
    assert.equal((await reserve(recordingId)).verified, true);
    assert.equal((await row(recordingId)).duration_seconds, 1);
  });
  it('does not accept missing, truncated, unencrypted or wrong-checksum objects', async () => {
    const recordingId = await create(), receipt = await reserve(recordingId);
    await assert.rejects(complete(recordingId, receipt), { status: 409 });
    for (const change of [{ bytes: 32043 }, { encrypted: false }, { checksum: 'wrong' }]) {
      land(receipt); objects.set(receipt.key, { ...objects.get(receipt.key)!, ...change });
      await assert.rejects(complete(recordingId, receipt), { status: 409 });
    }
    assert.equal(await uploadState(receipt.uploadId), 'pending');
    assert.equal((await row(recordingId)).duration_seconds, 0);
  });
  it('blocks a missing tail, a changed snapshot and stale generic pointer writes', async () => {
    const recordingId = await create(), first = await reserve(recordingId); land(first); await complete(recordingId, first);
    const second = await reserve(recordingId, { priorKeys: first.keys, durationSeconds: 2 });
    await assert.rejects(reserve(recordingId, { priorKeys: second.keys, durationSeconds: 3 }), { status: 409 });
    await assert.rejects(recover(recordingId, first.keys), { status: 409 });
    await assert.rejects(recover(recordingId, second.keys), { status: 409 });
    await assert.rejects(db.withActor(actor, tx => tx.query("UPDATE public.encounter_recordings SET segment_keys='{}' WHERE id=$1", [recordingId])), { code: '42501' });
    await assert.rejects(db.withActor(actor, tx => tx.query("UPDATE public.encounter_recordings SET status='claimed' WHERE id=$1", [recordingId])), { code: '42501' });
    assert.equal((await row(recordingId)).segment_keys.length, 2);
  });
  it('retains cleanup identity until late PUTs expire and does not reopen closed audio', async () => {
    const recordingId = await create(), receipt = await reserve(recordingId); land(receipt);
    await action(actor, 'close', { recordingId, status: 'discarded' }, store);
    assert.equal(objects.has(receipt.key), false); assert.equal(await uploadState(receipt.uploadId), 'retired');
    land(receipt); // An already-issued signature finishes after closure.
    await purge({ store }); assert.equal(objects.has(receipt.key), true);
    await assert.rejects(reserve(recordingId), { status: 409 });
    await assert.rejects(complete(recordingId, receipt), { status: 409 });
    await expireSignature(receipt.uploadId); await purge({ store });
    assert.equal(objects.has(receipt.key), false); assert.equal(await uploadState(receipt.uploadId), 'deleted');
    // S3 checks URL expiry when a request begins, not when a slow PUT finishes.
    // Retained receipts are rechecked after initial deletion as well.
    land(receipt); await retryCleanup(receipt.uploadId); await purge({ store });
    assert.equal(objects.has(receipt.key), false);
  });
  it('claims completed transcript coverage atomically, but refuses stale cleanup of an untranscribed tail', async () => {
    const fullId = await create(), tailId = await create();
    const full = await reserve(fullId), tail = await reserve(tailId); land(full); land(tail);
    await assert.rejects(action(actor, 'close', { recordingId: fullId, status: 'claimed' }, store), { status: 409 });
    const { workspaceAction } = await import('./workspaces.js');
    const sessionId = randomUUID();
    const payload = { transcript: 'Complete synthetic speech for the first recording only.', note: 'Plan: reviewed.', aiDraft: '', turns: [],
      preferences: { templateId: null, encounterLanguage: null, noteLanguage: null }, sections: [], templateName: null,
      isDraft: false, lockedSections: [], includedRecordingIds: [fullId, tailId], includedSegments: { [fullId]: 1, [tailId]: 0 }, review: null };
    const workspace = await workspaceAction(actor, 'save', { patientId, sessionId, expectedVersion: 0, mutationId: randomUUID(), payload });
    await workspaceAction(actor, 'attach', { id: workspace.id, patientId, sessionId, expectedVersion: workspace.version, mutationId: randomUUID(),
      note: { chief_complaint: 'Synthetic review', notes: payload.note, diagnosis: null, treatment_plan: null, audio_path: null, audio_duration_seconds: null, sections: [] } });
    assert.equal((await row(fullId)).status, 'claimed');
    assert.equal((await row(tailId)).status, 'recording');
    assert.equal(await uploadState(full.uploadId), 'pending', 'transcript coverage is not a fabricated storage verification');
    await action(actor, 'close', { recordingId: fullId, status: 'claimed' }, store);
    await assert.rejects(action(actor, 'close', { recordingId: tailId, status: 'claimed' }, store), { status: 409 });
    assert.equal(objects.has(tail.key), true);
  });
  it('keeps durable references across recording deletion and failed storage cleanup', async () => {
    const recordingId = await create(), receipt = await reserve(recordingId); land(receipt);
    await db.withoutActor(async tx => {
      await tx.query("SELECT set_config('app.allow_destructive_purge','on',true)");
      await tx.query('DELETE FROM public.encounter_recordings WHERE id=$1', [recordingId]);
    });
    assert.equal(await uploadState(receipt.uploadId), 'pending');
    await expireSignature(receipt.uploadId); failDelete = true;
    try { assert.ok((await purge({ store })).failed >= 1); } finally { failDelete = false; }
    assert.equal(await uploadState(receipt.uploadId), 'retired'); assert.equal(objects.has(receipt.key), true);
    await retryCleanup(receipt.uploadId); await purge({ store }); assert.equal(await uploadState(receipt.uploadId), 'deleted');
  });
  it('dry run does not delete bytes or mutate a cleanup receipt', async () => {
    const recordingId = await create(), receipt = await reserve(recordingId); land(receipt);
    await action(actor, 'close', { recordingId, status: 'discarded' }, store); land(receipt);
    await expireSignature(receipt.uploadId);
    assert.ok((await purge({ store, dryRun: true })).eligible >= 1);
    assert.equal(objects.has(receipt.key), true); assert.equal(await uploadState(receipt.uploadId), 'retired');
  });
});
