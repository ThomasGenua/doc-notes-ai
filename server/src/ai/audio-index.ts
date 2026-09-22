import { Router, type Express } from 'express';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { authenticate, limiter } from '../middleware.js';
import { withActor, type Actor } from '../db.js';
import { config } from '../config.js';
import { clinicalEndpoint, clinicalObject } from '../storage/config.js';
import { ownsKey } from '../storage/ownsKey.js';
import { dataBoundaryRefusal } from './boundary.js';
import { patientConsentRefusal, requestConsentRefusal } from './consent.js';
import {
  isRefusal,
  providerTiming,
  transcribeModel,
  transcribeUpstream,
  type ProviderSegment,
} from './transcribe.js';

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
 * server reads the object, cuts it with the same WAV contract the browser
 * used, calls the gateway once per segment under the same disclosure the
 * dictation route writes, and appends each segment to the row as it returns.
 * That one change is most of the feature:
 *
 *   RESUMABLE — a cancelled, failed or interrupted build restarts from the
 *   segment after the last one saved, and the screen is told where it resumed.
 *   REUSABLE — a complete row whose recording (key + byte length), transcript
 *   hash and model all match is handed back without a single request.
 *   CANCELLABLE — the row's status is re-read between segments, and the
 *   upstream request in flight is aborted through its AbortController, so a
 *   cancel stops the transfer rather than only ignoring its answer.
 *   HONEST ABOUT COST — the estimate is computed from the note's recorded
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

/** The browser's WAV contract (src/lib/audio.ts encodeWav): 16 kHz mono PCM16. */
export const SAMPLE_RATE = 16_000;
export const SEGMENT_SECONDS = 60;
export const MAX_SEGMENTS = 20;
/** 20 minutes of 16 kHz PCM16 plus the header, the browser's own ceiling. */
const MAX_AUDIO_BYTES = 40 * 1024 * 1024;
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
  };
}

/**
 * Cuts a recording into one-minute WAVs at measured PCM offsets.
 *
 * Accepts only the browser's own layout — a 44-byte canonical header, PCM16,
 * mono, 16 kHz — exactly as src/lib/audioReviewIndex.ts did. Anything else is
 * refused rather than guessed at: a wrong offset into compressed audio is not
 * an error, it is a link that plays the wrong minute of a patient's visit.
 */
export function wavSegments(buffer: Buffer): Array<{ index: number; start: number; end: number; wav: Buffer }> {
  if (buffer.length > MAX_AUDIO_BYTES || buffer.length < 46) {
    throw new Error('Audio indexing supports recordings up to 20 minutes in the app’s mono WAV format.');
  }
  const tag = (offset: number) => buffer.toString('ascii', offset, offset + 4);
  if (
    tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || tag(12) !== 'fmt ' || tag(36) !== 'data' ||
    buffer.readUInt32LE(16) !== 16 || buffer.readUInt16LE(20) !== 1 ||
    buffer.readUInt16LE(22) !== 1 || buffer.readUInt32LE(24) !== SAMPLE_RATE ||
    buffer.readUInt16LE(34) !== 16 || buffer.readUInt16LE(32) !== 2 ||
    buffer.readUInt32LE(40) !== buffer.length - 44 || (buffer.length - 44) % 2 !== 0
  ) {
    throw new Error('This audio format cannot be indexed safely. Use the full recording player.');
  }
  const samples = (buffer.length - 44) / 2;
  if (samples > MAX_SEGMENTS * SEGMENT_SECONDS * SAMPLE_RATE) {
    throw new Error('Audio indexing is limited to 20 minutes. Use the full recording player for this encounter.');
  }
  const perSegment = SEGMENT_SECONDS * SAMPLE_RATE;
  const out: Array<{ index: number; start: number; end: number; wav: Buffer }> = [];
  for (let offset = 0, index = 0; offset < samples; offset += perSegment, index++) {
    const length = Math.min(perSegment, samples - offset);
    const header = Buffer.alloc(44);
    header.write('RIFF', 0, 'ascii');
    header.writeUInt32LE(36 + length * 2, 4);
    header.write('WAVE', 8, 'ascii');
    header.write('fmt ', 12, 'ascii');
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(SAMPLE_RATE, 24);
    header.writeUInt32LE(SAMPLE_RATE * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36, 'ascii');
    header.writeUInt32LE(length * 2, 40);
    const pcm = buffer.subarray(44 + offset * 2, 44 + (offset + length) * 2);
    out.push({ index, start: offset / SAMPLE_RATE, end: (offset + length) / SAMPLE_RATE, wav: Buffer.concat([header, pcm]) });
  }
  return out;
}

/** The estimate, from what is already known about the note. Nothing is sent. */
export function estimateFor(audioDurationSeconds: number) {
  const segments = Math.max(1, Math.min(MAX_SEGMENTS, Math.ceil(audioDurationSeconds / SEGMENT_SECONDS)));
  const audioMinutes = audioDurationSeconds / 60;
  const rate = config.AI_TRANSCRIBE_USD_PER_MINUTE ?? null;
  return {
    audioSeconds: audioDurationSeconds,
    segments,
    requests: segments,
    model: transcribeModel(),
    timing: providerTiming() === 'none' ? ('segment' as const) : ('provider-segment' as const),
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
    const { rows } = await tx.query<IndexRow>(`SELECT * FROM public.note_audio_indexes WHERE id = $1`, [id]);
    return rows[0] ?? null;
  });
}

async function readAudio(key: string): Promise<Buffer> {
  const object = await s3.send(new GetObjectCommand(clinicalObject(key)));
  const body = object.Body;
  if (!body) throw new Error('empty object');
  const bytes = await body.transformToByteArray();
  return Buffer.from(bytes);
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

    let segments: ReturnType<typeof wavSegments>;
    try {
      const audio = await readAudio(row.audio_path);
      if (audio.length !== Number(row.audio_bytes)) {
        await fail('The recording changed since this index was started. Start it again.');
        return;
      }
      segments = wavSegments(audio);
    } catch (err) {
      await fail(err instanceof Error ? err.message : 'Could not read the stored recording');
      return;
    }
    if (segments.length !== row.total_segments) {
      await fail('The recording does not match this index. Start it again.');
      return;
    }

    for (let i = row.segments.length; i < segments.length; i++) {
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

      const segment = segments[i]!;
      const result = await transcribeUpstream({
        actor,
        file: new Blob([new Uint8Array(segment.wav)], { type: 'audio/wav' }),
        filename: `review-segment-${i + 1}.wav`,
        patientId: current.patient_id,
        language: null,
        mixed: false,
        bias: '',
        purpose: 'ai:audio-index-segment',
        signal: controller.signal,
        log,
      }).catch((err: unknown) => {
        if (controller.signal.aborted) return { status: 499, error: 'cancelled' } as const;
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
          ? result.segments.map((s) => ({ start: segment.start + s.start, end: segment.start + s.end, text: s.text }))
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

    const existing = SHA256.test(transcriptHash)
      ? await withActor(request.actor, async (tx) => {
          const { rows } = await tx.query<IndexRow>(
            `SELECT * FROM public.note_audio_indexes
              WHERE note_id = $1 AND audio_path = $2 AND transcript_hash = $3 AND model = $4
              ORDER BY updated_at DESC LIMIT 1`,
            [noteId, note.audio_path, transcriptHash, transcribeModel()],
          );
          return rows[0] ?? null;
        })
      : null;

    return void response.json({
      ...estimateFor(note.audio_duration_seconds ?? 0),
      durationKnown: note.audio_duration_seconds !== null,
      existing: existing ? present(existing) : null,
    });
  });

  /**
   * Start, resume, or reuse. One entry point on purpose: the screen should
   * not have to decide which it is doing, and getting it wrong is what pays
   * for requests twice.
   */
  // Each start reads the object and may transcribe up to twenty minutes of
  // audio, so it is limited harder than a text prompt; a clinician resuming
  // or re-asking a handful of times a minute is well inside this.
  router.post('/audio-index', authenticate, limiter(30, 60_000), async (request, response) => {
    const body = (request.body ?? {}) as { noteId?: string; transcriptHash?: string; aiConsent?: unknown };
    if (!UUID.test(String(body.noteId))) return void response.status(400).json({ error: 'noteId is required' });
    if (!SHA256.test(String(body.transcriptHash))) {
      return void response.status(400).json({ error: 'transcriptHash must be the SHA-256 of the transcript being indexed' });
    }
    const boundary = dataBoundaryRefusal();
    if (boundary) return void response.status(503).json({ error: boundary });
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
    let audio: Buffer;
    try {
      audio = await readAudio(note.audio_path);
    } catch (err) {
      request.log.warn({ err }, 'audio-index: could not read the recording');
      return void response.status(409).json({ error: 'Could not read the stored recording' });
    }
    let total: number;
    try {
      total = wavSegments(audio).length;
    } catch (err) {
      return void response.status(422).json({ error: err instanceof Error ? err.message : 'Unsupported audio' });
    }

    const timing = providerTiming() === 'none' ? 'segment' : 'provider-segment';
    const outcome = await withActor(request.actor, async (tx) => {
      const { rows: found } = await tx.query<IndexRow>(
        `SELECT * FROM public.note_audio_indexes
          WHERE physician_id = $1 AND note_id = $2 AND audio_path = $3 AND audio_bytes = $4
            AND transcript_hash = $5 AND model = $6
          FOR UPDATE`,
        [request.actor.userId, noteId, note.audio_path, audio.length, transcriptHash, transcribeModel()],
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
           (physician_id, note_id, patient_id, audio_path, audio_bytes, transcript_hash, model, timing, total_segments)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [request.actor.userId, noteId, note.patient_id, note.audio_path, audio.length, transcriptHash, transcribeModel(), timing, total],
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
