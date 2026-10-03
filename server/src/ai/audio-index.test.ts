import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomUUID, createHash } from 'node:crypto';

/**
 * The listening index as a job the server owns.
 *
 * Real Postgres, real routes, real job loop. Two things are stood in for: the
 * object store (a tiny HTTP server answering path-style GetObject/DeleteObject
 * for keys this file wrote) and the transcription gateway (a stub that counts
 * requests, can delay one, can answer with provider segments, and notices when
 * a request is abandoned mid-flight). Neither replaces anything the claims
 * below are about — ownership, consent, resumption, cancellation, reuse and
 * what the index is allowed to say about timing all run through the real code.
 *
 * The job's `hooks.beforeSegment` is the one seam: the loop yields there before
 * each segment, which is how a cancel is placed between two requests
 * deterministically rather than by racing a timer.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('recording listening index', { skip: !HAS_DB }, () => {
  // --- stand-ins ------------------------------------------------------------
  const objects = new Map<string, Buffer>();
  const deletedKeys: string[] = [];
  const ranges: Array<{ from: number; to: number }> = [];
  let store: Server;
  const gateway = {
    hits: 0,
    abandoned: 0,
    delayMs: 0,
    segments: null as null | Array<{ start: number; end: number; text: string; speaker?: string }>,
    verboseRequested: 0,
    diarizedRequested: 0,
    diarizedInvalidFields: 0,
    server: null as Server | null,
  };

  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let hooks: typeof import('./audio-index.js').hooks;
  let config: typeof import('../config.js').config;
  let runEncounterAudioPurge: typeof import('../cron/purge-encounter-audio.js').runEncounterAudioPurge;
  let issueAccessToken: typeof import('../auth/tokens.js').issueAccessToken;

  const physicianId = randomUUID();
  const otherPhysicianId = randomUUID();
  const purgePhysicianId = randomUUID();
  const patientId = randomUUID();
  let token = '';
  let otherToken = '';
  let purgeToken = '';

  /** N seconds of silent 16 kHz mono PCM16 in the browser's WAV layout. */
  function wav(seconds: number): Buffer {
    const samples = Math.round(seconds * 16_000);
    const buf = Buffer.alloc(44 + samples * 2);
    buf.write('RIFF', 0, 'ascii'); buf.writeUInt32LE(36 + samples * 2, 4); buf.write('WAVE', 8, 'ascii');
    buf.write('fmt ', 12, 'ascii'); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(16_000, 24); buf.writeUInt32LE(32_000, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
    buf.write('data', 36, 'ascii'); buf.writeUInt32LE(samples * 2, 40);
    return buf;
  }

  function serveStore(req: IncomingMessage, res: ServerResponse) {
    const key = decodeURIComponent((req.url ?? '').replace(/^\/patient-documents\//, '').split('?')[0]!);
    if (req.method === 'DELETE') { deletedKeys.push(key); res.writeHead(204); return void res.end(); }
    const body = objects.get(key);
    if (!body) { res.writeHead(404, { 'Content-Type': 'application/xml' }); return void res.end('<Error><Code>NoSuchKey</Code></Error>'); }
    const etag = `"${createHash('sha256').update(body).digest('hex')}"`;
    if (req.headers['if-match'] && req.headers['if-match'] !== etag) { res.writeHead(412); return void res.end(); }
    if (req.method === 'HEAD') { res.writeHead(200, { 'Content-Length': String(body.length), ETag: etag }); return void res.end(); }
    const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
    const from = range ? Number(range[1]) : 0, to = range ? Number(range[2]) : body.length - 1;
    if (range) ranges.push({ from, to });
    res.writeHead(range ? 206 : 200, { 'Content-Type': 'audio/wav', 'Content-Length': String(to - from + 1), ETag: etag,
      ...(range ? { 'Content-Range': `bytes ${from}-${to}/${body.length}` } : {}) });
    res.end(body.subarray(from, to + 1));
  }

  function serveGateway(req: IncomingMessage, res: ServerResponse) {
    let body = '';
    req.setEncoding('latin1');
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (!req.url?.includes('/audio/transcriptions')) { res.writeHead(404); return void res.end(); }
      gateway.hits++;
      if (body.includes('verbose_json')) gateway.verboseRequested++;
      if (body.includes('diarized_json')) {
        gateway.diarizedRequested++;
        if (!body.includes('auto') || /name="(?:prompt|language|timestamp_granularities\[\])"/.test(body)) gateway.diarizedInvalidFields++;
      }
      let answered = false;
      req.on('close', () => { if (!answered) gateway.abandoned++; });
      const answer = () => {
        if (req.destroyed) return;
        answered = true;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ text: `segment ${gateway.hits}`, ...(gateway.segments ? { segments: gateway.segments } : {}) }));
      };
      if (gateway.delayMs > 0) setTimeout(answer, gateway.delayMs); else answer();
    });
  }

  const addr = (s: Server) => `http://127.0.0.1:${(s.address() as { port: number }).port}`;

  before(async () => {
    store = createServer(serveStore);
    await new Promise<void>((r) => store.listen(0, '127.0.0.1', r));
    gateway.server = createServer(serveGateway);
    await new Promise<void>((r) => gateway.server!.listen(0, '127.0.0.1', r));

    process.env.S3_ENDPOINT = addr(store);
    process.env.S3_BUCKET = 'patient-documents';
    process.env.AWS_ACCESS_KEY_ID ??= 'test-access-key';
    process.env.AWS_SECRET_ACCESS_KEY ??= 'test-secret-key';
    process.env.AI_GATEWAY_URL = `${addr(gateway.server)}/v1/chat/completions`;
    process.env.AI_GATEWAY_API_KEY = 'test-key';
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    delete process.env.AI_TRANSCRIBE_USD_PER_MINUTE;

    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    ({ hooks } = await import('./audio-index.js'));
    ({ config } = await import('../config.js'));
    ({ runEncounterAudioPurge } = await import('../cron/purge-encounter-audio.js'));
    ({ issueAccessToken } = await import('../auth/tokens.js'));

    await db.withoutActor(async (tx) => {
      for (const [id, tag] of [[physicianId, 'idx'], [otherPhysicianId, 'idx-other'], [purgePhysicianId, 'idx-purge']] as const) {
        await tx.query(`INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`, [id, `${tag}-${id}@test.local`]);
      }
      await tx.query(`INSERT INTO public.patients (id, physician_id, first_name, last_name) VALUES ($1, $2, 'Listening', 'Index')`, [patientId, physicianId]);
      await tx.query(
        `INSERT INTO public.patient_ai_consent_events (physician_id, patient_id, recorded_by, action, consent_kind, notice_version, notice_text, gateway_host, boundary_acknowledged)
         VALUES ($1, $2, $1, 'granted', 'cross-border', 'test', 'test notice', '127.0.0.1', true)`,
        [physicianId, patientId],
      );
    });
    token = await issueAccessToken({ userId: physicianId, email: `idx-${physicianId}@test.local` });
    otherToken = await issueAccessToken({ userId: otherPhysicianId, email: `idx-other-${otherPhysicianId}@test.local` });
    purgeToken = await issueAccessToken({ userId: purgePhysicianId, email: `idx-purge-${purgePhysicianId}@test.local` });

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = addr(api);
  });

  after(async () => {
    hooks.beforeSegment = undefined;
    if (api) await new Promise<void>((r) => api.close(() => r()));
    if (store) await new Promise<void>((r) => store.close(() => r()));
    const upstream = gateway.server;
    if (upstream) await new Promise<void>((r) => upstream.close(() => r()));
    await db?.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      const ids = [[physicianId, otherPhysicianId, purgePhysicianId]];
      await tx.query(`DELETE FROM public.note_audio_indexes WHERE physician_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.note_revisions WHERE physician_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.patient_notes WHERE physician_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.patient_ai_consent_events WHERE physician_id = ANY($1::uuid[])`, ids);
      // audit_logs rows stay: audit_logs_block_mutations() refuses DELETE from
      // the admin role CI connects as, and the table has no foreign keys to hold.
      await tx.query(`DELETE FROM public.profiles WHERE user_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = ANY($1::uuid[])`, ids);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1::uuid[])`, ids);
    });
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  // --- helpers ----------------------------------------------------------------
  const call = (path: string, init: RequestInit = {}, bearer = token) =>
    fetch(`${baseUrl}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    });
  const HASH = 'a'.repeat(64);

  /** A note with a recording of `seconds` under the physician's own prefix. */
  async function newNote(seconds: number, who = physicianId, patient: string | null = patientId, opts: { bytes?: Buffer; createdAt?: string } = {}) {
    const key = `${who}/${randomUUID()}.wav`;
    objects.set(key, opts.bytes ?? wav(seconds));
    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.patient_notes (physician_id, patient_id, patient_name, notes, transcript, status, audio_path, audio_duration_seconds, created_at)
         VALUES ($1, $2, 'Listening Index', 'PLAN: rest.', 'the transcript', 'soap_pending', $3, $4, COALESCE($5::timestamptz, now()))
         RETURNING id`,
        [who, patient, key, Math.round(seconds), opts.createdAt ?? null],
      ),
    );
    return { id: rows[0]!.id, key };
  }

  async function untilNotBuilding(id: string, bearer = token, timeoutMs = 15_000) {
    const start = Date.now();
    for (;;) {
      const res = await call(`/audio-index/${id}`, {}, bearer);
      const body = (await res.json()) as { status: string; [k: string]: unknown };
      if (res.status !== 200) return { status: res.status, body };
      if (body.status !== 'building') return { status: 200, body };
      if (Date.now() - start > timeoutMs) throw new Error(`index ${id} still building after ${timeoutMs}ms`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  async function disclosures(purpose: string, who = physicianId) {
    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ n: string }>(
        `SELECT count(*) AS n FROM public.audit_logs WHERE physician_id = $1 AND action = 'disclose' AND table_name = $2`,
        [who, purpose],
      ),
    );
    return Number(rows[0]!.n);
  }

  // --- estimate -------------------------------------------------------------
  it('estimates from the recorded duration before anything is sent', async () => {
    const note = await newNote(150);
    const before = gateway.hits;
    const res = await call(`/audio-index/estimate?noteId=${note.id}&transcriptHash=${HASH}`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.segments, 3);
    assert.equal(body.requests, 3);
    assert.equal(body.audioSeconds, 150);
    assert.equal(body.timing, 'segment');
    assert.equal(body.usdPerMinute, null, 'no rate configured');
    assert.equal(body.estimatedUsd, null, 'no rate means no number — never a zero');
    assert.equal(body.existing, null);
    assert.equal(gateway.hits, before, 'an estimate must not transcribe anything');

    (config as { AI_TRANSCRIBE_USD_PER_MINUTE?: number }).AI_TRANSCRIBE_USD_PER_MINUTE = 0.006;
    try {
      const priced = (await (await call(`/audio-index/estimate?noteId=${note.id}`)).json()) as Record<string, unknown>;
      assert.equal(priced.usdPerMinute, 0.006);
      // 2.5 minutes × $0.006 = $0.015, shown as $0.02: rounded up, never down.
      assert.equal(priced.estimatedUsd, 0.02);
    } finally {
      delete (config as { AI_TRANSCRIBE_USD_PER_MINUTE?: number }).AI_TRANSCRIBE_USD_PER_MINUTE;
    }
  });

  // --- build, reuse, versions -----------------------------------------------
  it('builds one segment per minute, with a disclosure per request, and keeps the index', async () => {
    const note = await newNote(150);
    const hits = gateway.hits;
    const disclosed = await disclosures('ai:audio-index-segment');
    const res = await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) });
    assert.equal(res.status, 202);
    const started = (await res.json()) as { id: string; status: string; totalSegments: number; reused: boolean };
    assert.equal(started.status, 'building');
    assert.equal(started.totalSegments, 3);
    assert.equal(started.reused, false);

    const { body } = await untilNotBuilding(started.id);
    assert.equal(body.status, 'complete');
    const segments = body.segments as Array<{ index: number; start: number; end: number; text: string; provider: unknown }>;
    assert.deepEqual(segments.map((s) => [s.index, s.start, s.end]), [[0, 0, 60], [1, 60, 120], [2, 120, 150]]);
    assert.ok(segments.every((s) => s.text.startsWith('segment ')));
    assert.equal(body.timing, 'segment', 'the default model supplies no timing');
    assert.ok(segments.every((s) => s.provider === null));
    assert.equal(body.requestsMade, 3);
    assert.equal(body.audioSecondsSent, 150);
    assert.equal(gateway.hits - hits, 3);
    assert.equal((await disclosures('ai:audio-index-segment')) - disclosed, 3, 'every segment that left is a disclosure');

    // Second ask: handed back, no request, no disclosure.
    const again = await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) });
    assert.equal(again.status, 200);
    const reused = (await again.json()) as { id: string; reused: boolean; status: string };
    assert.equal(reused.id, started.id);
    assert.equal(reused.reused, true);
    assert.equal(reused.status, 'complete');
    assert.equal(gateway.hits - hits, 3);
    assert.equal((await disclosures('ai:audio-index-segment')) - disclosed, 3);

    // The estimate now says so too.
    const est = (await (await call(`/audio-index/estimate?noteId=${note.id}&transcriptHash=${HASH}`)).json()) as { existing: { id: string; status: string } | null };
    assert.equal(est.existing?.id, started.id);
    assert.equal(est.existing?.status, 'complete');

    // A different transcript version is a different index.
    const other = await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: 'b'.repeat(64), aiConsent: true }) });
    assert.equal(other.status, 202);
    const otherBody = (await other.json()) as { id: string; reused: boolean };
    assert.notEqual(otherBody.id, started.id);
    assert.equal(otherBody.reused, false);
    await untilNotBuilding(otherBody.id);
  });

  // --- cancel and resume ----------------------------------------------------
  it('stops between segments on cancel, keeps what was done, and resumes from there', async () => {
    const note = await newNote(150);
    const hits = gateway.hits;
    let release!: () => void;
    const reached = new Promise<void>((resolveReached) => {
      hooks.beforeSegment = async (index) => {
        if (index === 1) {
          resolveReached();
          await new Promise<void>((r) => { release = r; });
        }
      };
    });
    try {
      const res = await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) });
      const started = (await res.json()) as { id: string };
      await reached;
      const cancel = await call(`/audio-index/${started.id}/cancel`, { method: 'POST', body: '{}' });
      assert.equal(cancel.status, 200);
      assert.equal(((await cancel.json()) as { cancelledNow: boolean }).cancelledNow, true);
      release();
      const { body } = await untilNotBuilding(started.id);
      assert.equal(body.status, 'cancelled');
      assert.equal(body.completedSegments, 1, 'the segment already transcribed is kept');
      assert.equal(gateway.hits - hits, 1, 'nothing further was sent');

      hooks.beforeSegment = undefined;
      const resume = await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) });
      assert.equal(resume.status, 202);
      const resumed = (await resume.json()) as { id: string; resumedFrom: number; completedSegments: number };
      assert.equal(resumed.id, started.id, 'the same index, not a new one');
      assert.equal(resumed.resumedFrom, 1);
      const done = await untilNotBuilding(started.id);
      assert.equal(done.body.status, 'complete');
      assert.equal(done.body.completedSegments, 3);
      assert.equal(gateway.hits - hits, 3, 'the remaining two, not all three again');
    } finally {
      hooks.beforeSegment = undefined;
    }
  });

  it('stops at the next segment when the cancel was recorded by another instance', async () => {
    // The abort controller lives in one process. A cancel that reaches a
    // different instance can only set the row's status, so the loop must
    // re-read it between segments — this writes the status the way another
    // instance would, with no controller to abort, and expects the build to
    // stop there.
    const note = await newNote(150);
    const hits = gateway.hits;
    let release!: () => void;
    const reached = new Promise<void>((resolveReached) => {
      hooks.beforeSegment = async (index) => {
        if (index === 1) { resolveReached(); await new Promise<void>((r) => { release = r; }); }
      };
    });
    try {
      const started = (await (await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) })).json()) as { id: string };
      await reached;
      await db.withoutActor((tx) => tx.query(`UPDATE public.note_audio_indexes SET status = 'cancelled' WHERE id = $1`, [started.id]));
      release();
      const { body } = await untilNotBuilding(started.id);
      assert.equal(body.status, 'cancelled');
      assert.equal(body.completedSegments, 1);
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(gateway.hits - hits, 1, 'the flag alone must stop the next request');
    } finally {
      hooks.beforeSegment = undefined;
    }
  });

  it('aborts the request in flight on cancel, not just the ones after it', async () => {
    const note = await newNote(90);
    const hits = gateway.hits;
    const abandoned = gateway.abandoned;
    gateway.delayMs = 4_000;
    try {
      const res = await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) });
      const started = (await res.json()) as { id: string };
      // Wait until the gateway has the first request in hand.
      const t0 = Date.now();
      while (gateway.hits === hits && Date.now() - t0 < 5_000) await new Promise((r) => setTimeout(r, 25));
      assert.equal(gateway.hits, hits + 1);

      const t1 = Date.now();
      await call(`/audio-index/${started.id}/cancel`, { method: 'POST', body: '{}' });
      const { body } = await untilNotBuilding(started.id);
      assert.equal(body.status, 'cancelled');
      assert.ok(Date.now() - t1 < 3_000, 'cancel must not wait for the delayed answer');
      const t2 = Date.now();
      while (gateway.abandoned === abandoned && Date.now() - t2 < 2_000) await new Promise((r) => setTimeout(r, 25));
      assert.equal(gateway.abandoned, abandoned + 1, 'the upstream request was torn down');
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(gateway.hits, hits + 1, 'no second request after the cancel');
    } finally {
      gateway.delayMs = 0;
    }
  });

  it('resumes a build whose process died, and attaches to one that is live', async () => {
    const note = await newNote(120);
    const key = note.key;
    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.note_audio_indexes
           (physician_id, note_id, patient_id, audio_path, audio_bytes, transcript_hash, model, audio_etag, timing, total_segments, status, segments, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'segment', 2, 'building',
                 '[{"index":0,"start":0,"end":60,"text":"earlier","provider":null}]'::jsonb, now() - interval '11 minutes')
         RETURNING id`,
        [physicianId, note.id, patientId, key, objects.get(key)!.length, HASH, config.AI_TRANSCRIBE_MODEL, `"${createHash('sha256').update(objects.get(key)!).digest('hex')}"`],
      ),
    );
    const staleId = rows[0]!.id;
    const hits = gateway.hits;
    const res = await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) });
    assert.equal(res.status, 202);
    const body = (await res.json()) as { id: string; resumedFrom: number };
    assert.equal(body.id, staleId, 'the abandoned row is taken over, not duplicated');
    assert.equal(body.resumedFrom, 1);
    const done = await untilNotBuilding(staleId);
    assert.equal(done.body.status, 'complete');
    assert.equal(gateway.hits - hits, 1, 'only the segment the dead process never reached');
  });

  // --- what the index may claim about timing --------------------------------
  it('indexes and resumes a visit beyond twenty minutes using bounded storage ranges', async () => {
    const note = await newNote(21 * 60 + 7);
    let reached = 0;
    hooks.beforeSegment = async index => {
      if (index !== 20) return;
      reached++;
      const row = (await db.withoutActor(tx => tx.query<{ id: string }>('SELECT id FROM public.note_audio_indexes WHERE note_id=$1 AND status=\'building\'', [note.id]))).rows[0]!;
      await call(`/audio-index/${row.id}/cancel`, { method: 'POST', body: '{}' });
    };
    const hits = gateway.hits;
    const rangeStart = ranges.length;
    const start = (await (await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) })).json()) as { id: string; totalSegments: number };
    try {
      assert.equal(start.totalSegments, 22);
      const stopped = await untilNotBuilding(start.id);
      assert.equal(stopped.body.status, 'cancelled');
      assert.equal(stopped.body.completedSegments, 20);
      assert.equal(reached, 1);
      hooks.beforeSegment = undefined;
      const resumed = (await (await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) })).json()) as { id: string; resumedFrom: number };
      assert.equal(resumed.id, start.id); assert.equal(resumed.resumedFrom, 20);
      const complete = await untilNotBuilding(start.id);
      assert.equal(complete.body.status, 'complete'); assert.equal(gateway.hits - hits, 22);
      assert.ok(ranges.slice(rangeStart).every(range => range.to - range.from + 1 <= 60 * 16000 * 2));
    } finally { hooks.beforeSegment = undefined; }
  });

  it('keeps audio-derived voices request-local and persists only clinician-assigned roles', async () => {
    const mutable = config as { AI_AUDIO_REVIEW_MODEL?: string };
    mutable.AI_AUDIO_REVIEW_MODEL = 'openai/gpt-4o-transcribe-diarize';
    gateway.segments = [{ start: 1, end: 4, text: 'Good morning.', speaker: 'A' }, { start: 4, end: 10, text: 'My cough is better.', speaker: 'B' }];
    const before = gateway.diarizedRequested;
    const invalidBefore = gateway.diarizedInvalidFields;
    try {
      const note = await newNote(90);
      const started = (await (await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) })).json()) as { id: string };
      const completed = await untilNotBuilding(started.id);
      assert.equal(completed.body.speakerSource, 'audio-provider');
      assert.deepEqual(completed.body.speakerRoles, {});
      const segments = completed.body.segments as Array<{ provider: Array<{ speakerId: string; start: number }> }>;
      assert.equal(segments[0]!.provider[0]!.speakerId, '0:A');
      assert.equal(segments[1]!.provider[0]!.speakerId, '1:A');
      assert.equal(segments[1]!.provider[0]!.start, 61);
      assert.equal(gateway.diarizedRequested - before, 2);
      assert.equal(gateway.diarizedInvalidFields, invalidBefore, 'actual provider form omits unsupported diarization fields');
      const assigned = await call(`/audio-index/${started.id}/speaker-role`, { method: 'POST', body: JSON.stringify({ speakerId: '0:A', role: 'clinician' }) });
      assert.equal(assigned.status, 200);
      assert.deepEqual(((await assigned.json()) as { speakerRoles: unknown }).speakerRoles, { '0:A': 'clinician' });
      assert.deepEqual(((await (await call(`/audio-index/${started.id}`)).json()) as { speakerRoles: unknown }).speakerRoles, { '0:A': 'clinician' });
      assert.equal((await call(`/audio-index/${started.id}/speaker-role`, { method: 'POST', body: JSON.stringify({ speakerId: '0:A', role: 'patient' }) }, otherToken)).status, 404);
      assert.equal((await call(`/audio-index/${started.id}/speaker-role`, { method: 'POST', body: JSON.stringify({ speakerId: '0:C', role: 'patient' }) })).status, 400);
      const clear = await call(`/audio-index/${started.id}/speaker-role`, { method: 'POST', body: JSON.stringify({ speakerId: '0:A', role: null }) });
      const cleared = (await clear.json()) as { speakerRoles: unknown; speakerVersion: number };
      assert.deepEqual(cleared.speakerRoles, {});
      const request = { action: 'link', speakerIds: ['0:A','1:A'], role: 'clinician', version: cleared.speakerVersion, mutationId: randomUUID() };
      const review = (body: Record<string, unknown>, bearer = token) => call(`/audio-index/${started.id}/speaker-review`, { method: 'POST', body: JSON.stringify(body) }, bearer);
      const linkedResponse = await review(request); assert.equal(linkedResponse.status, 200);
      const linked = (await linkedResponse.json()) as { speakerVersion: number; speakerLinks: Record<string, string>; speakerRoles: unknown; speakerUndoAvailable: boolean };
      assert.equal(linked.speakerLinks['0:A'], linked.speakerLinks['1:A']); assert.equal(linked.speakerLinks['0:B'], undefined);
      assert.deepEqual(linked.speakerRoles, { '0:A': 'clinician', '1:A': 'clinician' }); assert.equal(linked.speakerUndoAvailable, true);
      const replay = (await (await review(request)).json()) as { speakerVersion: number }; assert.equal(replay.speakerVersion, linked.speakerVersion);
      assert.equal((await review({ ...request, role: 'patient' })).status, 409);
      assert.equal((await review({ ...request, mutationId: randomUUID() })).status, 409);
      assert.equal((await review({ ...request, version: linked.speakerVersion, mutationId: randomUUID() }, otherToken)).status, 404);
      const undo = await review({ action: 'undo', version: linked.speakerVersion, mutationId: randomUUID() }); assert.equal(undo.status, 200);
      const undone = (await undo.json()) as { speakerVersion: number; speakerLinks: unknown; speakerRoles: unknown; speakerUndoAvailable: boolean };
      assert.deepEqual(undone.speakerLinks, {}); assert.deepEqual(undone.speakerRoles, {}); assert.equal(undone.speakerUndoAvailable, false);
      assert.equal((await review({ action: 'undo', version: undone.speakerVersion, mutationId: randomUUID() })).status, 409);
      objects.get(note.key)!.writeInt16LE(42, 44);
      assert.equal((await review({ ...request, version: undone.speakerVersion, mutationId: randomUUID() })).status, 409);
    } finally { delete mutable.AI_AUDIO_REVIEW_MODEL; gateway.segments = null; }
  });

  it('does not reuse or present an index after a same-size recording replacement', async () => {
    const note = await newNote(2);
    const start = (await (await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) })).json()) as { id: string };
    await untilNotBuilding(start.id);
    objects.get(note.key)!.writeInt16LE(42, 44);
    const estimate = (await (await call(`/audio-index/estimate?noteId=${note.id}&transcriptHash=${HASH}`)).json()) as { existing: unknown };
    assert.equal(estimate.existing, null);
    const next = (await (await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) })).json()) as { id: string; reused: boolean };
    assert.notEqual(next.id, start.id); assert.equal(next.reused, false);
    await untilNotBuilding(next.id);
  });

  it('keeps provider timing only from a model known to supply it', async () => {
    gateway.segments = [{ start: 1.5, end: 4, text: 'segment' }];
    try {
      // Default model: verbose output is not even requested, and whatever a
      // gateway volunteers is not kept.
      const plain = await newNote(60);
      const verbose = gateway.verboseRequested;
      const r1 = (await (await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: plain.id, transcriptHash: HASH, aiConsent: true }) })).json()) as { id: string };
      const d1 = await untilNotBuilding(r1.id);
      assert.equal(d1.body.timing, 'segment');
      assert.equal((d1.body.segments as Array<{ provider: unknown }>)[0]!.provider, null);
      assert.equal(gateway.verboseRequested, verbose, 'verbose_json was not asked for');

      // A model that measures timestamps: asked for, kept, and shifted onto
      // the recording's clock.
      (config as { AI_TRANSCRIBE_MODEL: string }).AI_TRANSCRIBE_MODEL = 'openai/whisper-1';
      const timed = await newNote(90);
      const r2 = (await (await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: timed.id, transcriptHash: HASH, aiConsent: true }) })).json()) as { id: string; model: string };
      assert.equal(r2.model, 'openai/whisper-1');
      const d2 = await untilNotBuilding(r2.id);
      assert.equal(d2.body.timing, 'provider-segment');
      const segs = d2.body.segments as Array<{ start: number; provider: Array<{ start: number; end: number }> }>;
      assert.deepEqual(segs[0]!.provider, [{ start: 1.5, end: 4, text: 'segment' }]);
      assert.deepEqual(segs[1]!.provider, [{ start: 61.5, end: 64, text: 'segment' }], 'second minute offsets are shifted by 60');
      assert.equal(gateway.verboseRequested, verbose + 2);

      // Same model, gateway stops returning timestamps: the claim follows
      // what arrived.
      gateway.segments = null;
      const silent = await newNote(60);
      const r3 = (await (await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: silent.id, transcriptHash: HASH, aiConsent: true }) })).json()) as { id: string };
      const d3 = await untilNotBuilding(r3.id);
      assert.equal(d3.body.timing, 'segment');
    } finally {
      gateway.segments = null;
      (config as { AI_TRANSCRIBE_MODEL: string }).AI_TRANSCRIBE_MODEL = 'openai/gpt-4o-mini-transcribe';
    }
  });

  // --- refusals -------------------------------------------------------------
  it('refuses audio that is not the app’s own WAV layout, before any request', async () => {
    const note = await newNote(60, physicianId, patientId, { bytes: Buffer.from('ID3 not a wav file at all, but long enough to pass the size floor......') });
    const hits = gateway.hits;
    const res = await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) });
    assert.equal(res.status, 422);
    assert.equal(gateway.hits, hits);
  });

  it('needs the consent flag, a well-formed hash, and a session', async () => {
    const note = await newNote(60);
    assert.equal((await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH }) })).status, 403);
    assert.equal((await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: 'nope', aiConsent: true }) })).status, 400);
    const anon = await fetch(`${baseUrl}/audio-index`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) });
    assert.equal(anon.status, 401);
  });

  // --- ownership --------------------------------------------------------------
  it('is invisible to another clinician: start, read, cancel, discard', async () => {
    const note = await newNote(60);
    const mine = (await (await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) })).json()) as { id: string };
    await untilNotBuilding(mine.id);
    assert.equal((await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) }, otherToken)).status, 404);
    assert.equal((await call(`/audio-index/${mine.id}`, {}, otherToken)).status, 404);
    assert.equal((await call(`/audio-index/${mine.id}/cancel`, { method: 'POST', body: '{}' }, otherToken)).status, 404);
    assert.equal((await call(`/audio-index/${mine.id}`, { method: 'DELETE' }, otherToken)).status, 404);
    assert.equal((await call(`/audio-index/estimate?noteId=${note.id}`, {}, otherToken)).status, 404);
    // Still there for its owner.
    assert.equal((await call(`/audio-index/${mine.id}`)).status, 200);
  });

  it('refuses a recording key outside the caller’s own storage prefix', async () => {
    const foreignKey = `${otherPhysicianId}/${randomUUID()}.wav`;
    objects.set(foreignKey, wav(60));
    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ id: string }>(
        `INSERT INTO public.patient_notes (physician_id, patient_id, patient_name, notes, status, audio_path, audio_duration_seconds)
         VALUES ($1, $2, 'Foreign Key', 'x', 'soap_pending', $3, 60) RETURNING id`,
        [physicianId, patientId, foreignKey],
      ),
    );
    const res = await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: rows[0]!.id, transcriptHash: HASH, aiConsent: true }) });
    assert.equal(res.status, 403);
  });

  // --- consent and retention --------------------------------------------------
  it('is discarded the moment consent is withdrawn, and cannot be rebuilt', async () => {
    const withdrawingPatient = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(`INSERT INTO public.patients (id, physician_id, first_name, last_name) VALUES ($1, $2, 'With', 'Drawn')`, [withdrawingPatient, physicianId]);
      await tx.query(
        `INSERT INTO public.patient_ai_consent_events (physician_id, patient_id, recorded_by, action, consent_kind, notice_version, notice_text, gateway_host, boundary_acknowledged)
         VALUES ($1, $2, $1, 'granted', 'cross-border', 'test', 'test notice', '127.0.0.1', true)`,
        [physicianId, withdrawingPatient],
      );
    });
    const note = await newNote(60, physicianId, withdrawingPatient);
    const built = (await (await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) })).json()) as { id: string };
    assert.equal((await untilNotBuilding(built.id)).body.status, 'complete');

    // The withdrawal, recorded by the same path every screen uses.
    await db.withActor({ userId: physicianId, email: 'x' }, (tx) =>
      tx.query(
        `INSERT INTO public.patient_ai_consent_events (physician_id, patient_id, recorded_by, action, notice_version, notice_text)
         VALUES ($1, $2, $1, 'withdrawn', 'test', 'withdrawn')`,
        [physicianId, withdrawingPatient],
      ),
    );
    assert.equal((await call(`/audio-index/${built.id}`)).status, 404, 'the index built under the grant is gone');
    const again = await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) });
    assert.equal(again.status, 403);
    assert.match(((await again.json()) as { error: string }).error, /withdrew consent/);
  });

  it('stops a build in progress when consent is withdrawn under it', async () => {
    const p = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(`INSERT INTO public.patients (id, physician_id, first_name, last_name) VALUES ($1, $2, 'Mid', 'Build')`, [p, physicianId]);
      await tx.query(
        `INSERT INTO public.patient_ai_consent_events (physician_id, patient_id, recorded_by, action, consent_kind, notice_version, notice_text, gateway_host, boundary_acknowledged)
         VALUES ($1, $2, $1, 'granted', 'cross-border', 'test', 'test notice', '127.0.0.1', true)`,
        [physicianId, p],
      );
    });
    const note = await newNote(150, physicianId, p);
    const hits = gateway.hits;
    let release!: () => void;
    const reached = new Promise<void>((resolveReached) => {
      hooks.beforeSegment = async (index) => {
        if (index === 1) { resolveReached(); await new Promise<void>((r) => { release = r; }); }
      };
    });
    try {
      const started = (await (await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) })).json()) as { id: string };
      await reached;
      await db.withActor({ userId: physicianId, email: 'x' }, (tx) =>
        tx.query(
          `INSERT INTO public.patient_ai_consent_events (physician_id, patient_id, recorded_by, action, notice_version, notice_text)
           VALUES ($1, $2, $1, 'withdrawn', 'test', 'withdrawn')`,
          [physicianId, p],
        ),
      );
      release();
      // The row is gone, so the job finds nothing to continue and the index
      // cannot be read back; the second segment was never sent.
      const t0 = Date.now();
      while (Date.now() - t0 < 3_000 && (await call(`/audio-index/${started.id}`)).status === 200) await new Promise((r) => setTimeout(r, 50));
      assert.equal((await call(`/audio-index/${started.id}`)).status, 404);
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(gateway.hits - hits, 1);
    } finally {
      hooks.beforeSegment = undefined;
    }
  });

  it('is deleted with the recording when retention purges it', async () => {
    const purgePatient = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(`INSERT INTO public.patients (id, physician_id, first_name, last_name) VALUES ($1, $2, 'Purge', 'Case')`, [purgePatient, purgePhysicianId]);
      await tx.query(
        `INSERT INTO public.patient_ai_consent_events (physician_id, patient_id, recorded_by, action, consent_kind, notice_version, notice_text, gateway_host, boundary_acknowledged)
         VALUES ($1, $2, $1, 'granted', 'cross-border', 'test', 'test notice', '127.0.0.1', true)`,
        [purgePhysicianId, purgePatient],
      );
      await tx.query(`INSERT INTO public.profiles (user_id, full_name, encounter_audio_retention_days) VALUES ($1, 'Purge Physician', 1)`, [purgePhysicianId]);
    });
    const note = await newNote(60, purgePhysicianId, purgePatient, { createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString() });
    const built = (await (await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) }, purgeToken)).json()) as { id: string };
    assert.equal((await untilNotBuilding(built.id, purgeToken)).body.status, 'complete');

    const result = await runEncounterAudioPurge({ dryRun: false });
    assert.ok(result.purged >= 1, `purge reported ${JSON.stringify(result)}`);
    assert.ok(deletedKeys.includes(note.key), 'the object was deleted');
    assert.equal((await call(`/audio-index/${built.id}`, {}, purgeToken)).status, 404, 'the index did not outlive its audio');
    const { rows } = await db.withoutActor((tx) => tx.query<{ audio_path: string | null }>(`SELECT audio_path FROM public.patient_notes WHERE id = $1`, [note.id]));
    assert.equal(rows[0]!.audio_path, null);
  });

  it('can be discarded by its owner, after which a build starts from the beginning', async () => {
    const note = await newNote(60);
    const built = (await (await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) })).json()) as { id: string };
    await untilNotBuilding(built.id);
    assert.equal((await call(`/audio-index/${built.id}`, { method: 'DELETE' })).status, 204);
    assert.equal((await call(`/audio-index/${built.id}`)).status, 404);
    const hits = gateway.hits;
    const fresh = (await (await call('/audio-index', { method: 'POST', body: JSON.stringify({ noteId: note.id, transcriptHash: HASH, aiConsent: true }) })).json()) as { id: string; resumedFrom: number; reused: boolean };
    assert.notEqual(fresh.id, built.id);
    assert.equal(fresh.resumedFrom, 0);
    await untilNotBuilding(fresh.id);
    assert.equal(gateway.hits - hits, 1);
  });
});
