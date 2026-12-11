import { requireAccountCapability } from '../authz/accountCapabilities.js';
import express, { Router, type Express } from 'express';
import { dataBoundaryRefusal } from './boundary.js';
import { patientConsentRefusal, transcribeConsentRefusal } from './consent.js';
import { authenticate, requirePaidSubscription, limiter } from '../middleware.js';
import { withActor, type Actor } from '../db.js';
import { readLanguage } from './language.js';
import { describeUpstreamFailure } from './upstreamFailure.js';
import { deepgramApiKey, openAiApiKey } from './providers.js';
import { consumeUsage, planLimitMessage, releaseUsage, reserveUsage } from '../billing/entitlements.js';

/**
 * Speech-to-text for dictation and re-transcription.
 *
 * This is the one edge function that could not collapse into the AI registry
 * (src/ai/registry.ts), because it takes multipart audio rather than a JSON
 * prompt and calls a different gateway endpoint. It was therefore the one that
 * got left behind at the cutover: three call sites in the frontend were still
 * POSTing WAV audio straight to `https://<project>.platform.co/functions/v1/
 * transcribe-audio` with a hardcoded URL, bypassing the client shim that made
 * the rest of the migration a single environment variable.
 *
 * That mattered more than a broken feature. The project those requests named
 * does not exist, so today they simply fail — but the failure mode if that
 * project id were ever registered by someone else is a recording of a clinical
 * encounter, in the patient's own voice, delivered to a stranger.
 *
 * Ported from platform/functions/transcribe-audio/index.ts, keeping both
 * properties that mattered there:
 *
 *   1. Authenticated. The original ran with verify_jwt = false.
 *   2. The disclosure is recorded before the audio leaves, and if it cannot be
 *      recorded the audio does not leave. Audio of a consultation is PHI, and
 *      shipping it to a third-party processor is a disclosure exactly like
 *      shipping the text is — arguably the most identifying one the system
 *      makes, since a voice identifies a person on its own.
 */

/** Deepgram nova-2 — used when DEEPGRAM_API_KEY is set and no chat-gateway audio endpoint is configured. */
export const DEEPGRAM_LISTEN_URL = 'https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&mip_opt_out=true';

export function transcriptionConfigured() {
  const chatUrl = process.env.AI_GATEWAY_URL?.trim();
  const origin = chatUrl ? new URL(chatUrl).origin : '';
  const direct = origin === 'https://api.openai.com';
  const gatewayKey = direct ? openAiApiKey() : process.env.AI_GATEWAY_API_KEY?.trim();
  if (origin && gatewayKey) {
    const model = direct ? 'gpt-4o-mini-transcribe' : 'openai/gpt-4o-mini-transcribe';
    return { mode: 'gateway' as const, apiKey: gatewayKey, url: origin + '/v1/audio/transcriptions', model,
      providerLabel: `${model} via ${new URL(origin).host}` };
  }
  const dg = deepgramApiKey();
  if (dg) {
    return { mode: 'deepgram' as const, apiKey: dg, providerLabel: `deepgram nova-2 via api.deepgram.com` };
  }
  return null;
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
    authenticate, requireAccountCapability('scribe'), requirePaidSubscription,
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
      const boundary = dataBoundaryRefusal();
      if (boundary) {
        return void response.status(503).json({ error: boundary });
      }

      const txConfig = transcriptionConfigured();
      if (!txConfig) {
        request.log.error('Neither AI_GATEWAY_API_KEY+AI_GATEWAY_URL nor DEEPGRAM_API_KEY is configured');
        return void response.status(503).json({ error: 'Transcription is not configured' });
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
      const purpose = form.get('purpose') === 'written-note' ? 'written-note' : 'recording';
      const patientMissing = await patientConsentRefusal(request.actor, patientId, purpose);
      if (patientMissing) {
        return void response.status(403).json({ error: patientMissing });
      }

      // The spoken language, when the clinician has said what it is. Absent is
      // the default and stays the default — the model detects it, which is
      // what happened before. A wrong hint is worse than none, because it makes
      // the model transcribe confidently into the wrong language instead of
      // working it out from the audio, so an unrecognised code is refused
      // rather than dropped.
      const { code: language, error: languageError } = readLanguage(form.get('language'));
      if (languageError) {
        return void response.status(400).json({ error: languageError });
      }

      const audioSeconds = await wavDurationSeconds(file);
      if (audioSeconds === null) {
        return void response.status(400).json({
          error: 'GPTDoc could not determine this recording\'s duration. Record or upload WAV audio and try again.',
          code: 'unsupported_audio_metering',
        });
      }
      const reservation = await reserveUsage(
        request.actor.userId,
        'transcription_second',
        audioSeconds,
      );
      if (!reservation.allowed) {
        return void response.status(402).json({
          error: planLimitMessage('transcription_second'),
          code: 'plan_limit_reached',
          planKey: reservation.planKey,
          usedSeconds: reservation.used,
          limitSeconds: reservation.limit,
        });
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

      try {
        await withActor(request.actor, async (tx) => {
          await tx.query(`SELECT public.log_phi_disclosure($1, $2, $3, $4)`, [
            request.actor.userId,
            patientId,
            'ai:transcribe-audio',
            JSON.stringify({
              provider: txConfig.providerLabel,
              purpose,
              audio_bytes: file.size,
              content_type: file.type || 'audio/wav',
              // The biasing prompt is itself PHI leaving the platform — the
              // patient's medication and problem list, sent as text alongside
              // their voice. It is a smaller disclosure than the audio it rides
              // with, but it is a separate one and the record says so.
              vocabulary_chars: bias.length,
            }),
          ]);
        });
      } catch (err) {
        await releaseUsage(reservation.id).catch(() => undefined);
        request.log.error({ err }, 'transcribe-audio: disclosure audit failed, refusing to send');
        return void response
          .status(500)
          .json({ error: 'Unable to record disclosure; request refused' });
      }

      // Commit the charge before the paid provider receives the recording.
      // If metering is unavailable, the disclosure does not leave. Provider
      // failures below refund this event; an uncertain response remains
      // charged because the provider may already have processed the audio.
      try {
        await consumeUsage(reservation.id);
      } catch (error) {
        await releaseUsage(reservation.id).catch(() => undefined);
        request.log.error({ err: error }, 'transcription usage could not be committed');
        return void response.status(503).json({ error: 'Usage metering is temporarily unavailable' });
      }

      let res: Response;
      try {
        if (txConfig.mode === 'deepgram') {
          const bytes = Buffer.from(await file.arrayBuffer());
          const dgUrl = new URL(DEEPGRAM_LISTEN_URL);
          if (language) dgUrl.searchParams.set('language', language);
          if (bias) dgUrl.searchParams.set('keywords', bias.slice(0, 400));
          res = await fetch(dgUrl, {
            method: 'POST',
            headers: {
              Authorization: `Token ${txConfig.apiKey}`,
              'Content-Type': file.type || 'audio/wav',
            },
            body: bytes,
          });
        } else {
          const upstream = new FormData();
          upstream.append('model', txConfig.model);
          upstream.append('file', file, file.name || 'recording.wav');
          if (bias) upstream.append('prompt', bias);
          if (language) upstream.append('language', language);
          res = await fetch(txConfig.url, {
            method: 'POST',
            headers: { Authorization: `Bearer ${txConfig.apiKey}` },
            body: upstream,
          });
        }
      } catch (error) {
        // No response is not proof the provider did no work; keep this charge
        // to avoid blind retries bypassing limits after an uncertain outcome.
        request.log.error({ err: error }, 'transcription gateway unavailable');
        return void response.status(502).json({ error: 'Transcription service is unavailable' });
      }

      if (!res.ok) {
        await releaseUsage(reservation.id).catch(() => undefined);
        // The two the frontend handles specially pass through; everything else
        // collapses so gateway internals are not echoed to a browser.
        if (res.status === 429) {
          return void response
            .status(429)
            .json({ error: 'Rate limited. Please try again shortly.' });
        }
        if (res.status === 402) {
          return void response
            .status(402)
            .json({ error: 'AI credits exhausted. Add credits to continue.' });
        }
        request.log.error(await describeUpstreamFailure(res), 'transcription gateway error');
        return void response.status(502).json({ error: 'Transcription failed' });
      }

      let text = '';
      try {
        const data = (await res.json()) as any;
        if (txConfig.mode === 'deepgram') {
          text = String(data?.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? '');
        } else {
          text = String(data?.text ?? '');
        }
      } catch (error) {
        // The provider returned success and may have billed the request. A
        // malformed body is an integration failure, not evidence of no usage.
        request.log.error({ err: error }, 'transcription gateway returned malformed JSON');
        return void response.status(502).json({ error: 'Transcription service returned an invalid response' });
      }
      return void response.json({ text });
    },
  );

  app.use(router);
}

/** Reads duration from the WAV container produced by the GPTDoc recorder. */
async function wavDurationSeconds(file: File): Promise<number | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length < 44 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WAVE') {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let byteRate: number | null = null;
  let dataBytes: number | null = null;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const kind = ascii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + size > bytes.length) return null;
    if (kind === 'fmt ' && size >= 16) byteRate = view.getUint32(start + 8, true);
    if (kind === 'data') {
      dataBytes = size;
      break;
    }
    offset = start + size + (size % 2);
  }

  if (!byteRate || dataBytes === null) return null;
  const seconds = dataBytes / byteRate;
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null;
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}
