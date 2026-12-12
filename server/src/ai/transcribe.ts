import { practiceCodingJurisdiction } from './practiceJurisdiction.js';
import { routeForTransfer, unavailableProvider } from './legacy-egress.js';
import { usTranscribe, UnsupportedAudioLanguage } from './us-adapters.js';
import { WavReviewError } from './wav-review.js';
import express, { Router, type Express } from 'express';
import { dataBoundaryRefusal, deepgramBoundaryRefusal } from './boundary.js';
import { patientConsentRefusal, transcribeConsentRefusal } from './consent.js';
import { authenticate, limiter } from '../middleware.js';
import { withActor, type Actor } from '../db.js';
import { readSpokenLanguage } from './language.js';
import { terminologyHint } from '../terminology/routes.js';
import { describeUpstreamFailure } from './upstreamFailure.js';
import { config } from '../config.js';
import { aiAccessRefusal } from '../billing/access.js';
import { deepgramApiKey, deepgramApiUrl } from './providers.js';
import {
  parseDeepgramResponse,
  timingForModel,
  transcriptionFields,
  validatedProviderSegments,
  type ProviderTiming,
  type ProviderSegment,
} from './transcribe-capabilities.js';
export { parseDeepgramResponse, providerDiarization } from './transcribe-capabilities.js';
export type { ProviderTiming, ProviderSegment } from './transcribe-capabilities.js';

/**
 * Speech-to-text for dictation and re-transcription.
 *
 * This is the one edge function that could not collapse into the AI registry
 * (src/ai/registry.ts), because it takes multipart audio rather than a JSON
 * prompt and calls a different gateway endpoint. It was therefore the one that
 * got left behind at the cutover: three call sites in the frontend were still
 * POSTing WAV audio straight to `https://<project>.supabase.co/functions/v1/
 * transcribe-audio` with a hardcoded URL, bypassing the client shim that made
 * the rest of the migration a single environment variable.
 *
 * That mattered more than a broken feature. The project those requests named
 * does not exist, so today they simply fail — but the failure mode if that
 * project id were ever registered by someone else is a recording of a clinical
 * encounter, in the patient's own voice, delivered to a stranger.
 *
 * Ported from supabase/functions/transcribe-audio/index.ts, keeping both
 * properties that mattered there:
 *
 *   1. Authenticated. The original ran with verify_jwt = false.
 *   2. The disclosure is recorded before the audio leaves, and if it cannot be
 *      recorded the audio does not leave. Audio of a consultation is PHI, and
 *      shipping it to a third-party processor is a disclosure exactly like
 *      shipping the text is — arguably the most identifying one the system
 *      makes, since a voice identifies a person on its own.
 */

const GATEWAY_BASE = process.env.AI_GATEWAY_URL
  ? new URL(process.env.AI_GATEWAY_URL).origin
  : 'https://ai.gateway.lovable.dev';
const TRANSCRIBE_URL = `${GATEWAY_BASE}/v1/audio/transcriptions`;

/**
 * Read at call time rather than captured at import, so a test can point the
 * gateway at a model that supplies timing and prove the index honours it — and
 * so the job records the model that actually ran, not the one at start-up.
 */
export function transcribeModel(): string {
  return config.AI_TRANSCRIBE_MODEL;
}

/**
 * What timing the transcription provider can actually return, by model.
 *
 * A table, not a response check. The listening index offers a link to the
 * minute of recording a quote came from, and the screen used to say plainly
 * that this was a segment, not a sentence. Sentence-level links are only
 * honest when the provider returns timestamps it measured; asking every model
 * for `verbose_json` and keeping whatever comes back would let a gateway that
 * fabricates or rounds timestamps turn into sentence links nobody verified.
 * So the request is only made, and the result only kept, for a model known to
 * supply them. The default model supplies none, and the index says so.
 */
export function providerTiming(model: string = transcribeModel()): ProviderTiming {
  return timingForModel(model);
}

export interface UpstreamTranscription {
  text: string;
  /** Present only when providerTiming(model) is not 'none' AND the response carried them. */
  segments: ProviderSegment[] | null;
  timing: ProviderTiming;
  /** True when segments came from audio-level speaker diarization rather than text inference. */
  diarized?: boolean;
}

export interface UpstreamRefusal {
  status: number;
  error: string;
  /** Set when the account, not the audio, is why: the screen offers the plans. */
  code?: string;
}

/**
 * The transfer itself: the disclosure, then the audio, then the answer.
 *
 * Shared by the dictation route below and the listening-index job
 * (ai/audio-index.ts), so the two cannot drift on the properties that matter:
 * no audio leaves before the disclosure is written, a failed disclosure refuses
 * the transfer, the model is the configured one, and timing is only kept from
 * a model known to supply it. `signal` lets a caller abort the upstream request
 * — a cancelled index build stops the transfer in flight instead of paying for
 * an answer it will discard.
 */
export async function transcribeUpstream(options: {
  actor: Actor;
  file: Blob;
  filename: string;
  patientId: string | null;
  language: string | null;
  mixed: boolean;
  bias: string;
  purpose: string;
  /** Review jobs may opt into a different operator-configured model. */
  model?: string;
  /** Actual measured length bounds any timestamps returned by the provider. */
  durationSeconds?: number;
  signal?: AbortSignal;
  log: { error: (obj: unknown, msg?: string) => void };
}): Promise<UpstreamTranscription | UpstreamRefusal> {
  const { actor, file, filename, patientId, language, mixed, bias, purpose, signal, log } = options;
  const route = await routeForTransfer(actor, await practiceCodingJurisdiction(actor), 'transcription');
  const MODEL = options.model ?? transcribeModel();
  const fields = transcriptionFields(MODEL, bias, language);
  const explicitGatewayUrl = process.env.AI_GATEWAY_URL?.trim() || '';
  const apiKey = process.env.AI_GATEWAY_API_KEY?.trim() || '';
  const dgKey = deepgramApiKey();
  const useDeepgram = !route && Boolean(dgKey) && !explicitGatewayUrl && !options.model;
  const deepgramBase = deepgramApiUrl() || 'https://api.deepgram.com/v1/listen';
  if (useDeepgram) {
    // Refused before the disclosure is written and before a byte of audio is
    // read: Deepgram is a different processor from the text gateway, and the
    // production boundary has to name it explicitly. Only this branch is
    // gated; gateway transcription is unchanged.
    const deepgramRefusal = deepgramBoundaryRefusal();
    if (deepgramRefusal) {
      log.error('Deepgram transcription refused by the AI data boundary');
      return { status: 503, error: deepgramRefusal };
    }
  }
  if (!route && !useDeepgram && !apiKey) {
    log.error('AI_GATEWAY_API_KEY is not configured');
    return { status: 503, error: 'Transcription is not configured' };
  }

  // Asked before the disclosure is written: a refused account discloses
  // nothing, and the trail must not say audio left when it did not.
  const unpaid = await aiAccessRefusal(actor.userId);
  if (unpaid) return { status: unpaid.status, ...unpaid.body };

  const providerLabel = route ? route.id : useDeepgram
    ? `nova-2 via ${new URL(deepgramBase).host}`
    : `${MODEL} via ${new URL(TRANSCRIBE_URL).host}`;

  try {
    await withActor(actor, async (tx) => {
      await tx.query(`SELECT public.log_phi_disclosure($1, $2, $3, $4)`, [
        actor.userId,
        patientId,
        purpose,
        JSON.stringify({
          provider: providerLabel,
          audio_bytes: file.size,
          content_type: file.type || 'audio/wav',
          // The biasing prompt is itself PHI leaving the platform — the
          // patient's medication and problem list, sent as text alongside
          // their voice. It is a smaller disclosure than the audio it rides
          // with, but it is a separate one and the record says so.
          vocabulary_chars: route || useDeepgram ? 0 : (fields.prompt?.length ?? 0),
          language_mode: mixed ? 'mixed' : language ? 'single' : 'auto',
          acoustic_diarization: useDeepgram,
        }),
      ]);
    });
  } catch (err) {
    log.error({ err }, `${purpose}: disclosure audit failed, refusing to send`);
    return { status: 500, error: 'Unable to record disclosure; request refused' };
  }

  const timeout = AbortSignal.timeout(300_000);
  if (route?.id === 'aws-transcribe') {
    try {
      const text = await usTranscribe(route.region, file, mixed ? null : language, signal ? AbortSignal.any([signal, timeout]) : timeout);
      return { text, timing: 'none', segments: null };
    } catch (error) {
      if (error instanceof WavReviewError) return { status: 415, error: 'AWS Transcribe requires a mono 16 kHz PCM16 WAV recording.' };
      if (error instanceof UnsupportedAudioLanguage) return { status: 422, error: 'The US Transcribe adapter supports English, French and Spanish.' };
      return unavailableProvider(actor, 'transcription', route.id);
    }
  }
  if (useDeepgram) {
    const dgUrl = new URL(deepgramBase);
    dgUrl.searchParams.set('model', 'nova-2');
    dgUrl.searchParams.set('smart_format', 'true');
    dgUrl.searchParams.set('punctuate', 'true');
    dgUrl.searchParams.set('diarize', 'true');
    dgUrl.searchParams.set('utterances', 'true');
    if (language && !mixed) {
      dgUrl.searchParams.set('language', language);
    } else {
      dgUrl.searchParams.set('detect_language', 'true');
    }
    const audioBytes = Buffer.from(await file.arrayBuffer());
    const dgRes = await fetch(dgUrl.toString(), {
      method: 'POST',
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      headers: {
        Authorization: `Token ${dgKey}`,
        'Content-Type': file.type || 'audio/wav',
      },
      body: audioBytes,
    });
    if (!dgRes.ok) {
      if (dgRes.status === 429) return { status: 429, error: 'Rate limited. Please try again shortly.' };
      if (dgRes.status === 402) return { status: 402, error: 'AI credits exhausted. Add credits to continue.' };
      log.error(await describeUpstreamFailure(dgRes), 'deepgram transcription error');
      return { status: 502, error: 'Transcription failed' };
    }
    const parsed = parseDeepgramResponse(await dgRes.json(), options.durationSeconds ?? null);
    return {
      text: parsed.text,
      segments: parsed.segments,
      timing: parsed.segments ? 'segment' : 'none',
      diarized: parsed.diarized,
    };
  }

  const timing = providerTiming(MODEL);
  const upstream = new FormData();
  upstream.append('model', MODEL);
  upstream.append('file', file, filename);
  for (const [key, value] of Object.entries(fields)) upstream.append(key, value);

  // Uploads up to 24 MB of audio and waits for the transcript; long, but not
  // unbounded — and cancellable by the caller.
  const res = await fetch(TRANSCRIBE_URL, {
    method: 'POST',
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    headers: { Authorization: `Bearer ${apiKey}` },
    body: upstream,
  });

  if (!res.ok) {
    // The two the frontend handles specially pass through; everything else
    // collapses so gateway internals are not echoed to a browser.
    if (res.status === 429) return { status: 429, error: 'Rate limited. Please try again shortly.' };
    if (res.status === 402) return { status: 402, error: 'AI credits exhausted. Add credits to continue.' };
    log.error(await describeUpstreamFailure(res), 'transcription gateway error');
    return { status: 502, error: 'Transcription failed' };
  }

  const data = (await res.json()) as { text?: string; segments?: unknown };
  const segments = validatedProviderSegments(data.segments, MODEL, options.durationSeconds ?? null);
  return {
    text: data.text ?? '',
    segments: segments && segments.length > 0 ? segments : null,
    // A model that should supply timing and did not is reported as none: the
    // claim follows what arrived, never what was requested.
    timing: segments && segments.length > 0 ? timing : 'none',
    diarized: Boolean(segments && segments.length > 0 && segments.every((s) => Boolean(s.speakerId))),
  };
}

export function isRefusal(result: UpstreamTranscription | UpstreamRefusal): result is UpstreamRefusal {
  return 'status' in result;
}

/**
 * Matches the original. The client already segments long recordings
 * (src/hooks/useVoiceDictation.tsx) precisely so no single request approaches
 * this, so hitting it means something is wrong rather than a long consult.
 */
const MAX_BYTES = 24 * 1024 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Caps the biasing prompt. Transcription models weight the prompt as leading
 * context, and past a certain length it starts steering the output rather than
 * only sharpening the vocabulary — a long list of conditions can coax the model
 * into hearing them. Enough room for a real medication list, not enough to
 * rewrite what was said.
 */
const MAX_BIAS_CHARS = 900;

/**
 * Builds a vocabulary hint from the patient's own chart.
 *
 * The terms most often misheard in a consultation are drug names, and the drug
 * names most likely to be spoken are the ones already on the patient's list.
 * Feeding them to the transcription model as leading context is what a
 * medical-domain ASR does with a custom lexicon; this is the same idea using
 * the chart that is already there.
 *
 * Read through withActor, so it is the requesting clinician's own access that
 * decides what comes back. A physician who cannot see this patient gets nothing
 * and the transcription proceeds unbiased, rather than the server quietly
 * reading a chart on their behalf.
 *
 * Phrased as a sentence rather than a bare list because these models take the
 * prompt as a style and vocabulary sample, not as a term list.
 */
async function chartVocabulary(actor: Actor, patientId: string): Promise<string> {
  const terms = await withActor(actor, async (tx) => {
    const { rows } = await tx.query<{ allergies: string[] | null; meds: string[] | null }>(
      `SELECT allergies, current_medications AS meds FROM public.patients WHERE id = $1`,
      [patientId],
    );
    if (rows.length === 0) return [];

    const { rows: problems } = await tx.query<{ problem_name: string | null }>(
      `SELECT problem_name FROM public.patient_problems
        WHERE patient_id = $1 AND status = 'active' AND resolution_date IS NULL
        ORDER BY updated_at DESC NULLS LAST
        LIMIT 20`,
      [patientId],
    );

    return [
      ...(rows[0]?.meds ?? []),
      ...(rows[0]?.allergies ?? []),
      ...problems.map((p) => p.problem_name ?? ''),
    ];
  });

  const unique = [...new Set(terms.map((t) => String(t ?? '').trim()).filter(Boolean))];
  if (unique.length === 0) return '';

  const prompt = `Clinical consultation. Terms that may occur: ${unique.join(', ')}.`;
  return prompt.length > MAX_BIAS_CHARS ? `${prompt.slice(0, MAX_BIAS_CHARS - 1)}.` : prompt;
}

export function transcribeRoutes(app: Express): void {
  const router = Router();

  router.post(
    '/transcribe-audio',
    authenticate,
    // Tighter than the 60/min the text functions get. Each of these carries
    // megabytes and costs a transcription call, and the client sends one per
    // segment, so a stuck recording loop is expensive in a way a text prompt
    // is not.
    limiter(20, 60_000),
    // The global express.json() ignores multipart, so the body arrives
    // unparsed. Buffering it is what the Deno original did too (req.formData()
    // buffers); the whole file has to be in hand to forward it upstream
    // regardless. The limit is enforced here rather than only after parsing so
    // an oversized upload is refused while it is still arriving.
    express.raw({ type: 'multipart/form-data', limit: MAX_BYTES }),
    async (request, response) => {
      // The audio being uploaded is the patient's own voice, which makes this
      // the most identifying transfer in the system — it is gated exactly as
      // the text functions are.
      const boundary = await practiceCodingJurisdiction(request.actor) !== 'US' && dataBoundaryRefusal();
      if (boundary) {
        return void response.status(503).json({ error: boundary });
      }

      const raw = request.body;
      const contentType = request.headers['content-type'];
      if (!Buffer.isBuffer(raw) || !contentType?.startsWith('multipart/form-data')) {
        return void response.status(400).json({ error: 'Expected a multipart upload' });
      }

      // Node's own multipart parser, via the undici Response implementation.
      // Avoids a dependency for the single multipart endpoint in the server,
      // and is the same parser shape the Deno function used.
      let form: FormData;
      try {
        form = await new Response(raw, { headers: { 'content-type': contentType } }).formData();
      } catch {
        return void response.status(400).json({ error: 'Malformed multipart upload' });
      }

      const file = form.get('file');
      if (!(file instanceof File) || file.size === 0) {
        return void response.status(400).json({ error: 'No audio file provided' });
      }
      if (file.size > MAX_BYTES) {
        return void response
          .status(413)
          .json({ error: 'Recording too large. Please record shorter segments.' });
      }

      // Optional, and null is an accepted answer rather than a reason to skip
      // the log: dictation started from a scratchpad genuinely has no patient
      // in scope yet, and a disclosure with an unknown patient is still a
      // disclosure that has to appear in the trail.
      const rawPatientId = form.get('patientId');
      const patientId =
        typeof rawPatientId === 'string' && UUID.test(rawPatientId) ? rawPatientId : null;

      const missingConsent = transcribeConsentRefusal(form);
      if (missingConsent) {
        return void response.status(403).json({ error: missingConsent });
      }
      const patientMissing = await patientConsentRefusal(request.actor, patientId);
      if (patientMissing) {
        return void response.status(403).json({ error: patientMissing });
      }

      // The spoken language, when the clinician has said what it is. Absent is
      // the default and stays the default — the model detects it, which is
      // what happened before. A wrong hint is worse than none, because it makes
      // the model transcribe confidently into the wrong language instead of
      // working it out from the audio, so an unrecognised code is refused
      // rather than dropped.
      const { code: language, mixed, error: languageError } = readSpokenLanguage(form.get('language'));
      if (languageError) {
        return void response.status(400).json({ error: languageError });
      }

      // Read before the disclosure is written, so the disclosure can record
      // that the chart terms went out with the audio. Failure here is not fatal
      // — transcription without biasing is the previous behaviour, not a broken
      // request — so it degrades to an empty vocabulary.
      let bias = '';
      if (patientId) {
        try {
          bias = await chartVocabulary(request.actor, patientId);
        } catch (err) {
          request.log.warn({ err }, 'transcribe-audio: could not read chart vocabulary');
        }
      }

      let personalTerms = '';
      try { personalTerms = await terminologyHint(request.actor, language); } catch { /* Optional hints must not block transcription. */ }
      if (personalTerms) bias = [bias, personalTerms].filter(Boolean).join('\n');
      const result = await transcribeUpstream({
        actor: request.actor,
        file,
        filename: file.name || 'recording.wav',
        patientId,
        language,
        mixed,
        bias,
        purpose: 'ai:transcribe-audio',
        log: request.log,
      });
      if (isRefusal(result)) {
        return void response
          .status(result.status)
          .json(result.code ? { error: result.error, code: result.code } : { error: result.error });
      }
      return void response.json({
        text: result.text,
        ...(result.segments?.length ? { segments: result.segments } : {}),
        ...(result.diarized ? { diarized: true } : {}),
      });
    },
  );

  app.use(router);
}
