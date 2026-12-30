import { refuseLegacyEgress } from './legacy-egress.js';
import { Router, type Express } from 'express';
import { createHash } from 'node:crypto';
import { changeSpeakerReview, SpeakerReviewError, type SpeakerState } from './speaker-review.js';
import { S3Client, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { authenticate, limiter } from '../middleware.js';
import { withActor, type Actor } from '../db.js';
import { config } from '../config.js';
import { accountAccess, aiEntryRefusal } from '../billing/access.js';
import { clinicalEndpoint, clinicalObject } from '../storage/config.js';
import { ownsKey } from '../storage/ownsKey.js';
import { dataBoundaryRefusal } from './boundary.js';
import { consentKindForCurrentGateway, patientConsentRefusal, requestConsentRefusal } from './consent.js';
import {
  isRefusal,
  providerTiming,
  providerDiarization,
  transcribeModel,
  transcribeProvider,
  transcribeUpstream,
  type ProviderSegment,
  type UpstreamRefusal,
} from './transcribe.js';
import { MAX_AUDIO_BYTES, MAX_SEGMENTS, SEGMENT_SECONDS, WavReviewError, wavLayout, wavPiece, pieceWav, type WavLayout } from './wav-review.js';
export { SAMPLE_RATE, MAX_SEGMENTS, SEGMENT_SECONDS, wavSegments } from './wav-review.js';

/**
 * The recording listening index, built and kept by the server.
 *
 * Before this the index was the browser's: it downloaded the whole recording,
 * cut it into one-minute WAVs, sent each to the gateway and held the result in
 * component state. Closing the note lost it, cancelling lost the requests
 * already paid for, and opening the same note tomorrow paid for all of them
 * again. Nothing recorded that the work had been done.
 *
 * Now a build is a row in note_audio_indexes (server/migrations/0014). The
 * server reads bounded object ranges with the same WAV contract the browser
 * used, calls the gateway once per segment under the same disclosure the
 * dictation route writes, and appends each segment to the row as it returns.
 * That one change is most of the feature:
 *
 *   RESUMABLE — a cancelled, failed or interrupted build restarts from the
 *   segment after the last one saved, and the screen is told where it resumed.
 *   REUSABLE — a complete row whose recording (key + byte length + ETag), transcript
 *   hash and model all match is handed back without a single request.
 *   CANCELLABLE — the row's status is re-read between segments, and the
 *   upstream request in flight is aborted through its AbortController, so a
 *   cancel stops the transfer rather than only ignoring its answer.
 *   HONEST ABOUT COST — the estimate is computed from the recording's measured
 *   duration before anything is sent, at an operator-configured rate, and
 *   says when no rate is configured rather than showing nothing.
 *   HONEST ABOUT TIMING — the row's `timing` says whether the provider
 *   supplied timestamps; the default model does not, and the screen offers
 *   minute-of-recording links, never sentence ones, unless it did.
 *
 * WHAT IT NEVER OUTLIVES. The retention purge deletes the rows with the audio;
 * a consent withdrawal discards them by trigger; the job re-checks consent
 * between segments and stops if the grant is gone.
 *
 * ONE PROCESS RUNS A BUILD. The in-flight AbortController lives in this
 * process's memory. A cancel that reaches another instance still lands — the
 * status flag is read from the database between segments — but the request
 * in flight on the running instance finishes first. Documented, not hidden.
 */

const REGION = process.env.AWS_REGION ?? 'ca-central-1';
const endpoint = clinicalEndpoint();
const s3 = new S3Client(endpoint ? { region: REGION, endpoint, forcePathStyle: true } : { region: REGION });

/** A 'building' row untouched this long was abandoned by a process that died. */
const STALE_BUILD_MS = 10 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;

export interface IndexSegment {
  index: number;
  start: number;
  end: number;
  text: string;
  /** The provider's own timestamps within this segment, when it supplied them. */
  provider: ProviderSegment[] | null;
}

interface IndexRow {
  id: string;
  physician_id: string;
  note_id: string;
  patient_id: string | null;
  audio_path: string;
  audio_bytes: string | number;
  audio_etag: string;
  speaker_roles: Record<string, 'clinician' | 'patient' | 'caregiver' | 'interpreter' | 'other'>;
  speaker_links: Record<string, string>;
  speaker_version: number;
  speaker_previous_state: SpeakerState | null;
  speaker_mutation_id: string | null;
  speaker_mutation_hash: string | null;
  transcript_hash: string;
  model: string;
  timing: 'segment' | 'provider-segment';
  status: 'building' | 'complete' | 'cancelled' | 'failed';
  total_segments: number;
  segments: IndexSegment[];
  requests_made: number;
  audio_seconds_sent: string | number;
  failure: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

/** What the screen is told. Everything it needs, nothing it should not hold. */
export function present(row: IndexRow, extra: { reused?: boolean; resumedFrom?: number } = {}) {
  return {
    id: row.id,
    noteId: row.note_id,
    audioPath: row.audio_path,
    transcriptHash: row.transcript_hash,
    model: row.model,
    timing: row.timing,
    status: row.status,
    totalSegments: row.total_segments,
    completedSegments: row.segments.length,
    segments: row.segments,
    requestsMade: row.requests_made,
    audioSecondsSent: Number(row.audio_seconds_sent),
    failure: row.failure,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    reused: extra.reused ?? false,
    resumedFrom: extra.resumedFrom ?? 0,
    speakerRoles: row.speaker_roles ?? {},
    speakerLinks: row.speaker_links ?? {},
    speakerVersion: row.speaker_version ?? 1,
    speakerUndoAvailable: Boolean(row.speaker_previous_state),
    speakerSource: row.segments.some((segment) => segment.provider?.some((span) => span.speakerId)) ? 'audio-provider' : 'none',
  };
}

export function reviewModel(): string {
  // The review-model override names a gateway model; a deployment whose
  // transcription runs on DeepSeek (or Deepgram) records that provider's own
  // label instead, so the index and its reuse check never claim a gateway model.
  return transcribeProvider() === 'gateway' ? (config.AI_AUDIO_REVIEW_MODEL ?? transcribeModel()) : transcribeModel();
}

/** The estimate, from what is already known about the note. Nothing is sent. */
export function estimateFor(audioDurationSeconds: number) {
  const segments = Math.max(1, Math.min(MAX_SEGMENTS, Math.ceil(audioDurationSeconds / SEGMENT_SECONDS)));
  const audioMinutes = audioDurationSeconds / 60;
  const rate = config.AI_AUDIO_REVIEW_USD_PER_MINUTE ?? (reviewModel() === transcribeModel() ? config.AI_TRANSCRIBE_USD_PER_MINUTE : null) ?? null;
  return {
    audioSeconds: audioDurationSeconds,
    segments,
    requests: segments,
    model: reviewModel(),
    timing: providerTiming(reviewModel()) === 'none' ? ('segment' as const) : ('provider-segment' as const),
    speakerCapability: providerDiarization(reviewModel()) ? 'audio-provider' : 'none',
    maxMinutes: MAX_SEGMENTS,
    usdPerMinute: rate,
    // Rounded up to the cent; an estimate that rounds down under-states.
    estimatedUsd: rate === null ? null : Math.ceil(audioMinutes * rate * 100) / 100,
    exceedsLimit: audioDurationSeconds > MAX_SEGMENTS * SEGMENT_SECONDS,
  };
}

/** Builds in flight on this instance, by index id, for cancellation. */
const inflight = new Map<string, AbortController>();

/** For tests: the loop yields here between segments. */
export const hooks: { beforeSegment?: ((index: number) => Promise<void> | void) | undefined } = {};

async function readRow(actor: Actor, id: string): Promise<IndexRow | null> {
  return withActor(actor, async (tx) => {
    const { rows } = await tx.query<IndexRow>(`SELECT * FROM public.note_audio_indexes WHERE id = $1 AND physician_id=$2`, [id, actor.userId]);
    return rows[0] ?? null;
  });
}

/** Enforce a real partial response before consuming any bytes. Never buffer a full long visit. */
async function readRange(key: string, etag: string, bytes: number, from: number, to: number, signal?: AbortSignal): Promise<Buffer> {
  const length = to - from + 1;
  const object = await s3.send(new GetObjectCommand({ ...clinicalObject(key), Range: `bytes=${from}-${to}`, IfMatch: etag }), signal ? { abortSignal: signal } : {});
  if (!object.Body) throw new Error('The recording is empty.');
  if (object.ContentLength !== length || object.ContentRange !== `bytes ${from}-${to}/${bytes}` || object.ETag !== etag) {
    // Some compatible stores ignore Range. Refuse rather than read an unbounded response.
    (object.Body as unknown as { destroy?: () => void }).destroy?.();
    throw new Error('Storage did not return the requested recording range safely.');
  }
  const chunks: Buffer[] = [];
  let received = 0;
  try {
    for await (const part of object.Body as AsyncIterable<Uint8Array>) {
      received += part.length;
      if (received > length) throw new Error('Storage returned too many recording bytes.');
      chunks.push(Buffer.from(part));
    }
  } catch (err) {
    (object.Body as unknown as { destroy?: () => void }).destroy?.();
    throw err;
  }
  if (received !== length) throw new Error('Storage returned an incomplete recording range.');
  return Buffer.concat(chunks, received);
}

async function readLayout(key: string, signal?: AbortSignal): Promise<WavLayout & { etag: string }> {
  const object = await s3.send(new HeadObjectCommand(clinicalObject(key)), signal ? { abortSignal: signal } : {});
  const bytes = object.ContentLength;
  if (bytes === undefined || bytes < 46 || bytes > MAX_AUDIO_BYTES) {
    throw new WavReviewError('Audio indexing supports recordings up to 90 minutes in the app’s mono WAV format.');
  }
  if (!object.ETag) throw new Error('Storage did not provide a stable recording identity.');
  const header = await readRange(key, object.ETag, bytes, 0, 43, signal);
  return { ...wavLayout(header, bytes), etag: object.ETag };
}

/**
 * The build. Runs detached; the screen polls the row.
 *
 * Every segment: is the row still there and still 'building' (a cancel or a
 * consent withdrawal changes that), is consent still active, then the
 * transfer under an AbortController registered for this id. The segment is
 * appended to the row before the next one starts, so the furthest point the
 * build reached is always on disk.
 */
async function runBuild(actor: Actor, id: string, log: { error: (o: unknown, m?: string) => void; info: (o: unknown, m?: string) => void }) {
  const controller = new AbortController();
  inflight.set(id, controller);
  const fail = async (message: string, status: 'failed' | 'cancelled' = 'failed') => {
    await withActor(actor, (tx) =>
      tx.query(
        `UPDATE public.note_audio_indexes SET status = $2, failure = $3 WHERE id = $1 AND status = 'building'`,
        [id, status, status === 'failed' ? message : null],
      ),
    );
  };
  try {
    const row = await readRow(actor, id);
    if (!row || row.status !== 'building') return;

    let layout: WavLayout & { etag: string };
    try {
      layout = await readLayout(row.audio_path, controller.signal);
      if (layout.bytes !== Number(row.audio_bytes) || layout.etag !== row.audio_etag) {
        await fail('The recording changed since this index was started. Start it again.');
        return;
      }
    } catch (err) {
      await fail(err instanceof Error ? err.message : 'Could not read the stored recording');
      return;
    }
    if (layout.totalSegments !== row.total_segments) {
      await fail('The recording does not match this index. Start it again.');
      return;
    }

    for (let i = row.segments.length; i < layout.totalSegments; i++) {
      await hooks.beforeSegment?.(i);
      // Re-read, not remembered: a cancel, a withdrawal (which deletes the
      // row) or a purge (likewise) since the last segment ends the build here.
      const current = await readRow(actor, id);
      if (!current || current.status !== 'building') return;
      if (controller.signal.aborted) {
        await fail('cancelled', 'cancelled');
        return;
      }
      const consent = await patientConsentRefusal(actor, current.patient_id);
      if (consent) {
        await fail(consent);
        return;
      }

      const segment = wavPiece(layout, i);
      const pcm = await readRange(row.audio_path, layout.etag, layout.bytes, segment.from, segment.to, controller.signal);
      const result = await transcribeUpstream({
        actor,
        file: new Blob([new Uint8Array(pieceWav(pcm))], { type: 'audio/wav' }),
        filename: `review-segment-${i + 1}.wav`,
        patientId: current.patient_id,
        language: null,
        mixed: false,
        bias: '',
        purpose: 'ai:audio-index-segment',
        model: row.model,
        durationSeconds: segment.end - segment.start,
        signal: controller.signal,
        log,
      }).catch((err: unknown): UpstreamRefusal => {
        if (controller.signal.aborted) return { status: 499, error: 'cancelled' };
        throw err;
      });

      if (isRefusal(result)) {
        if (result.status === 499) {
          await fail('cancelled', 'cancelled');
          return;
        }
        await fail(result.error);
        return;
      }

      // The provider's timestamps are relative to the segment it was sent;
      // shifted onto the recording's clock so a link can seek the player.
      const provider =
        result.timing === 'segment' && result.segments
          ? result.segments.map((s) => ({ start: segment.start + s.start, end: segment.start + s.end, text: s.text,
              ...(s.speakerId ? { speakerId: `${i}:${s.speakerId}` } : {}) }))
          : null;
      const done: IndexSegment = { index: i, start: segment.start, end: segment.end, text: result.text.trim(), provider };

      const { rowCount } = await withActor(actor, (tx) =>
        tx.query(
          `UPDATE public.note_audio_indexes
              SET segments = segments || $2::jsonb,
                  requests_made = requests_made + 1,
                  audio_seconds_sent = audio_seconds_sent + $3,
                  -- The claim follows what arrived. One segment without
                  -- provider timing makes the whole index segment-timed:
                  -- a link that is sentence-level in one minute and
                  -- minute-level in the next cannot be explained on screen.
                  timing = CASE WHEN $4::boolean THEN timing ELSE 'segment' END
            WHERE id = $1 AND status = 'building' AND jsonb_array_length(segments) = $5`,
          [id, JSON.stringify(done), segment.end - segment.start, provider !== null, i],
        ),
      );
      // Someone else appended or the row changed under us: stop rather than
      // write a segment twice.
      if (rowCount === 0) return;
    }

    await withActor(actor, (tx) =>
      tx.query(
        `UPDATE public.note_audio_indexes
            SET status = 'complete', completed_at = now(), failure = NULL
          WHERE id = $1 AND status = 'building' AND jsonb_array_length(segments) = total_segments`,
        [id],
      ),
    );
    log.info({ indexId: id }, 'audio index complete');
  } catch (err) {
    log.error({ err, indexId: id }, 'audio index build failed');
    await fail('The index could not be built. Nothing partial was discarded; start it again to resume.').catch(() => undefined);
  } finally {
    inflight.delete(id);
  }
}

export function audioIndexRoutes(app: Express): void {
  const router = Router();
  // Mounted at /audio-index, not /ai/audio-index: the registry's generic
  // POST /ai/:function is registered first and would answer 404 for a name it
  // does not know before this router ever saw the request.

  /**
   * Before anything is sent: how many requests, how much audio, and what it
   * will cost at the configured rate. Also whether a usable index already
   * exists, so the screen can say "no requests needed" instead of guessing.
   */
  router.get('/audio-index/estimate', authenticate, async (request, response) => {
    const noteId = String((request.query as { noteId?: string }).noteId ?? '');
    const transcriptHash = String((request.query as { transcriptHash?: string }).transcriptHash ?? '');
    if (!UUID.test(noteId)) return void response.status(400).json({ error: 'noteId is required' });

    const note = await withActor(request.actor, async (tx) => {
      const { rows } = await tx.query<{ audio_path: string | null; audio_duration_seconds: number | null; patient_id: string | null }>(
        `SELECT audio_path, audio_duration_seconds, patient_id FROM public.patient_notes WHERE id = $1 AND physician_id = $2`,
        [noteId, request.actor.userId],
      );
      return rows[0] ?? null;
    });
    if (!note) return void response.status(404).json({ error: 'Note not found' });
    if (!note.audio_path) return void response.status(409).json({ error: 'This note has no recording' });

    if (!ownsKey(note.audio_path, request.actor.userId)) return void response.status(403).json({ error: 'The recording is outside your storage' });
    let layout: WavLayout & { etag: string };
    try { layout = await readLayout(note.audio_path); }
    catch (err) { return void response.status(err instanceof WavReviewError ? 422 : 409).json({ error: err instanceof WavReviewError ? err.message : 'Could not inspect the stored recording safely. Use the full player.' }); }

    const existing = SHA256.test(transcriptHash)
      ? await withActor(request.actor, async (tx) => {
          const { rows } = await tx.query<IndexRow>(
            `SELECT * FROM public.note_audio_indexes
              WHERE note_id = $1 AND audio_path = $2 AND transcript_hash = $3 AND model = $4 AND audio_etag = $5
              ORDER BY updated_at DESC LIMIT 1`,
            [noteId, note.audio_path, transcriptHash, reviewModel(), layout.etag],
          );
          return rows[0] ?? null;
        })
      : null;

    return void response.json({
      ...estimateFor(layout.seconds),
      durationKnown: true,
      existing: existing ? present(existing) : null,
    });
  });

  /**
   * Start, resume, or reuse. One entry point on purpose: the screen should
   * not have to decide which it is doing, and getting it wrong is what pays
   * for requests twice.
   */
  // Each start reads a header and may transcribe up to ninety minutes of
  // audio, so it is limited harder than a text prompt; a clinician resuming
  // or re-asking a handful of times a minute is well inside this.
  router.post('/audio-index', authenticate, limiter(30, 60_000), async (request, response) => {
    const body = (request.body ?? {}) as { noteId?: string; transcriptHash?: string; aiConsent?: unknown };
    if (!UUID.test(String(body.noteId))) return void response.status(400).json({ error: 'noteId is required' });
    if (!SHA256.test(String(body.transcriptHash))) {
      return void response.status(400).json({ error: 'transcriptHash must be the SHA-256 of the transcript being indexed' });
    }
    await refuseLegacyEgress(request.actor, 'audio review model');
    const boundary = dataBoundaryRefusal();
    if (boundary) return void response.status(503).json({ error: boundary });
    // Each segment is a paid transcription and is counted where it is sent
    // (transcribeUpstream). Asked here as well so an account that may not
    // spend is told so now, not by a job that fails on its first segment.
    const unpaid = aiEntryRefusal(await accountAccess(request.actor.userId));
    if (unpaid) return void response.status(unpaid.status).json(unpaid.body);
    const consentFlag = requestConsentRefusal(body, true);
    if (consentFlag) return void response.status(403).json({ error: consentFlag });

    const noteId = String(body.noteId);
    const transcriptHash = String(body.transcriptHash);
    const note = await withActor(request.actor, async (tx) => {
      const { rows } = await tx.query<{ id: string; audio_path: string | null; patient_id: string | null }>(
        `SELECT id, audio_path, patient_id FROM public.patient_notes WHERE id = $1 AND physician_id = $2`,
        [noteId, request.actor.userId],
      );
      return rows[0] ?? null;
    });
    if (!note) return void response.status(404).json({ error: 'Note not found' });
    if (!note.audio_path) return void response.status(409).json({ error: 'This note has no recording' });
    if (!note.patient_id) return void response.status(403).json({ error: 'Attach this note to a patient first' });
    // The key is text the row's owner could have set to anything; the job
    // reads it with bucket-wide credentials, so it must be theirs.
    if (!ownsKey(note.audio_path, request.actor.userId)) {
      return void response.status(403).json({ error: 'The recording is outside your storage' });
    }
    const consent = await patientConsentRefusal(request.actor, note.patient_id);
    if (consent) return void response.status(403).json({ error: consent });

    // The object's size is the second half of the recording's identity, and
    // reading it is also the first thing that can fail; better here, with a
    // message, than inside a detached job.
    let layout: WavLayout & { etag: string };
    try {
      layout = await readLayout(note.audio_path);
    } catch (err) {
      request.log.warn({ err }, 'audio-index: could not read the recording');
      return void response.status(err instanceof WavReviewError ? 422 : 409).json({ error: err instanceof WavReviewError ? err.message : 'Could not read the stored recording' });
    }
    const total = layout.totalSegments;

    const timing = providerTiming(reviewModel()) === 'none' ? 'segment' : 'provider-segment';
    const outcome = await withActor(request.actor, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`audio-index:${request.actor.userId}:${noteId}`]);
      const { rows: found } = await tx.query<IndexRow>(
        `SELECT * FROM public.note_audio_indexes
          WHERE physician_id = $1 AND note_id = $2 AND audio_path = $3 AND audio_bytes = $4
            AND transcript_hash = $5 AND model = $6 AND audio_etag = $7
          FOR UPDATE`,
        [request.actor.userId, noteId, note.audio_path, layout.bytes, transcriptHash, reviewModel(), layout.etag],
      );
      const existing = found[0];
      if (existing?.status === 'complete') {
        await tx.query(`UPDATE public.note_audio_indexes SET last_used_at = now() WHERE id = $1`, [existing.id]);
        return { row: existing, reused: true, resumedFrom: existing.segments.length, start: false };
      }
      if (existing) {
        const fresh = existing.status === 'building' && Date.now() - new Date(existing.updated_at).getTime() < STALE_BUILD_MS;
        if (fresh) return { row: existing, reused: false, resumedFrom: existing.segments.length, start: false };
        const { rows } = await tx.query<IndexRow>(
          `UPDATE public.note_audio_indexes
              SET status = 'building', failure = NULL, total_segments = $2
            WHERE id = $1 RETURNING *`,
          [existing.id, total],
        );
        return { row: rows[0]!, reused: false, resumedFrom: existing.segments.length, start: true };
      }
      const { rows } = await tx.query<IndexRow>(
        `INSERT INTO public.note_audio_indexes
           (physician_id, note_id, patient_id, audio_path, audio_bytes, transcript_hash, model, timing, total_segments, audio_etag)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING *`,
        [request.actor.userId, noteId, note.patient_id, note.audio_path, layout.bytes, transcriptHash, reviewModel(), timing, total, layout.etag],
      );
      return { row: rows[0]!, reused: false, resumedFrom: 0, start: true };
    });

    if (outcome.start && !inflight.has(outcome.row.id)) {
      void runBuild(request.actor, outcome.row.id, request.log);
    }
    return void response.status(outcome.reused ? 200 : 202).json(present(outcome.row, { reused: outcome.reused, resumedFrom: outcome.resumedFrom }));
  });

  router.get('/audio-index/:id', authenticate, async (request, response) => {
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return void response.status(404).json({ error: 'Not found' });
    const row = await readRow(request.actor, id);
    if (!row) return void response.status(404).json({ error: 'Not found' });
    return void response.json(present(row));
  });

  router.post('/audio-index/:id/speaker-review', authenticate, limiter(60, 60_000), async (request, response) => {
    const id = String(request.params.id);
    const body = (request.body ?? {}) as Record<string, unknown>;
    if (!UUID.test(id) || !Number.isSafeInteger(body.version) || Number(body.version) < 1 || typeof body.mutationId !== 'string' || !UUID.test(body.mutationId)) {
      return void response.status(400).json({ error: 'Speaker review identity, version and mutation ID are required' });
    }
    try {
      const hash = createHash('sha256').update(JSON.stringify({ action: body.action, speakerIds: body.speakerIds, role: body.role, version: body.version })).digest('hex');
      const next = await withActor(request.actor, async tx => {
        const row = (await tx.query<IndexRow>(`SELECT i.* FROM public.note_audio_indexes i
          JOIN public.patient_notes n ON n.id=i.note_id AND n.physician_id=i.physician_id
          JOIN public.patients p ON p.id=i.patient_id AND p.physician_id=i.physician_id
          WHERE i.id=$1 AND i.physician_id=$2 AND n.patient_id=i.patient_id AND n.audio_path=i.audio_path
            AND p.archived_at IS NULL FOR UPDATE OF i FOR SHARE OF n,p`, [id, request.actor.userId])).rows[0];
        if (!row) throw new SpeakerReviewError(404, 'Current recording index not found');
        if (row.status !== 'complete') throw new SpeakerReviewError(409, 'Finish the audio index before reviewing voices');
        // Local review does not send audio to an AI service, but may not revive
        // an index withdrawn/deleted by the consent or retention workflow.
        const consent = (await tx.query<{ action: string; consent_kind: string | null }>(`SELECT action,consent_kind
          FROM public.patient_ai_consent_events WHERE patient_id=$1 AND physician_id=$2
          ORDER BY occurred_at DESC,created_at DESC,id DESC LIMIT 1`, [row.patient_id, request.actor.userId])).rows[0];
        if (consent?.action !== 'granted' || consent.consent_kind !== consentKindForCurrentGateway()) throw new SpeakerReviewError(403, 'Current recording consent is required');
        if (!ownsKey(row.audio_path, request.actor.userId)) throw new SpeakerReviewError(404, 'Recording not found');
        const source = await s3.send(new HeadObjectCommand(clinicalObject(row.audio_path)), { abortSignal: AbortSignal.timeout(10_000) });
        if (source.ETag !== row.audio_etag || source.ContentLength !== Number(row.audio_bytes)) throw new SpeakerReviewError(409, 'The recording changed. Rebuild its listening index.');
        if (row.speaker_mutation_id === body.mutationId) {
          if (row.speaker_mutation_hash !== hash) throw new SpeakerReviewError(409, 'Mutation ID was already used for another change');
          return row;
        }
        if (row.speaker_version !== body.version) throw new SpeakerReviewError(409, 'Speaker review changed. Reload before continuing.');
        const available = [...new Set(row.segments.flatMap(part => part.provider?.flatMap(span => span.speakerId ? [span.speakerId] : []) ?? []))];
        const state = { roles: row.speaker_roles, links: row.speaker_links };
        const changed = body.action === 'undo' ? row.speaker_previous_state : changeSpeakerReview(available, state, body);
        if (!changed) throw new SpeakerReviewError(409, 'No speaker change is available to undo');
        const updated = (await tx.query<IndexRow>(`UPDATE public.note_audio_indexes SET speaker_roles=$3::jsonb,speaker_links=$4::jsonb,
          speaker_previous_state=$5::jsonb,speaker_version=speaker_version+1,speaker_mutation_id=$6,speaker_mutation_hash=$7
          WHERE id=$1 AND physician_id=$2 RETURNING *`, [id, request.actor.userId, JSON.stringify(changed.roles), JSON.stringify(changed.links),
          body.action === 'undo' ? null : JSON.stringify(state), body.mutationId, hash])).rows[0]!;
        await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
          VALUES($1,$1,'update','note_audio_indexes',$2,$3,$4::jsonb)`, [request.actor.userId, id, row.patient_id,
          JSON.stringify({ event: 'speaker-review', operation: body.action, version: updated.speaker_version, selected_count: Array.isArray(body.speakerIds) ? body.speakerIds.length : 0 })]);
        return updated;
      });
      response.json(present(next));
    } catch (error) {
      if (error instanceof SpeakerReviewError) return void response.status(error.status).json({ error: error.message });
      request.log.error('speaker review could not be confirmed');
      response.status(409).json({ error: 'Speaker review could not be confirmed. Reload before continuing.' });
    }
  });

  /** Audio separates voices; only a clinician assigns their clinical roles. */
  router.post('/audio-index/:id/speaker-role', authenticate, async (request, response) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { speakerId?: unknown; role?: unknown };
    const roles = new Set(['clinician', 'patient', 'caregiver', 'interpreter', 'other']);
    if (!UUID.test(id) || typeof body.speakerId !== 'string' || !/^\d{1,2}:[A-Za-z0-9_-]{1,64}$/.test(body.speakerId) ||
        (body.role !== null && (typeof body.role !== 'string' || !roles.has(body.role)))) {
      return void response.status(400).json({ error: 'Invalid speaker assignment' });
    }
    const speakerId = body.speakerId;
    const role = body.role;
    const updated = await withActor(request.actor, async (tx) => {
      const row = (await tx.query<IndexRow>('SELECT * FROM public.note_audio_indexes WHERE id=$1 AND physician_id=$2 FOR UPDATE', [id, request.actor.userId])).rows[0];
      if (!row) return { status: 404, error: 'Index not found' } as const;
      if (row.status !== 'complete') return { status: 409, error: 'Finish the audio index before assigning speaker roles' } as const;
      if (!row.segments.some(segment => segment.provider?.some(span => span.speakerId === speakerId))) {
        return { status: 400, error: 'This speaker is not present in the audio index' } as const;
      }
      const state = changeSpeakerReview(row.segments.flatMap(part => part.provider?.flatMap(span => span.speakerId ? [span.speakerId] : []) ?? []),
        { roles: row.speaker_roles, links: row.speaker_links }, { action: 'assign', speakerIds: [speakerId], role });
      const next = (await tx.query<IndexRow>(`UPDATE public.note_audio_indexes
        SET speaker_roles=$2::jsonb,speaker_version=speaker_version+1,speaker_previous_state=NULL,speaker_mutation_id=NULL,speaker_mutation_hash=NULL
        WHERE id=$1 RETURNING *`, [id, JSON.stringify(state.roles)])).rows[0]!;
      await tx.query(`INSERT INTO public.audit_logs (physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
        VALUES($1,$1,'update','note_audio_indexes',$2,$3,$4::jsonb)`, [request.actor.userId, id, row.patient_id, JSON.stringify({ event: 'speaker-role', speakerId, role })]);
      return { row: next } as const;
    });
    if (updated.error !== undefined) return void response.status(updated.status).json({ error: updated.error });
    return void response.json(present(updated.row));
  });

  /**
   * Stops the build. The flag is what every instance sees; the abort is what
   * this one can do about the request in flight.
   */
  router.post('/audio-index/:id/cancel', authenticate, async (request, response) => {
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return void response.status(404).json({ error: 'Not found' });
    const { rowCount } = await withActor(request.actor, (tx) =>
      tx.query(`UPDATE public.note_audio_indexes SET status = 'cancelled' WHERE id = $1 AND status = 'building'`, [id]),
    );
    inflight.get(id)?.abort();
    const row = await readRow(request.actor, id);
    if (!row) return void response.status(404).json({ error: 'Not found' });
    return void response.json({ ...present(row), cancelledNow: (rowCount ?? 0) > 0 });
  });

  router.delete('/audio-index/:id', authenticate, async (request, response) => {
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return void response.status(404).json({ error: 'Not found' });
    inflight.get(id)?.abort();
    const { rowCount } = await withActor(request.actor, (tx) =>
      tx.query(`DELETE FROM public.note_audio_indexes WHERE id = $1`, [id]),
    );
    if (!rowCount) return void response.status(404).json({ error: 'Not found' });
    return void response.status(204).end();
  });

  app.use(router);
}
