import express, { Router, type Express } from 'express';
import { authenticate, limiter } from '../middleware.js';
import { withActor } from '../db.js';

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

const MODEL = 'openai/gpt-4o-mini-transcribe';

/**
 * Matches the original. The client already segments long recordings
 * (src/hooks/useVoiceDictation.tsx) precisely so no single request approaches
 * this, so hitting it means something is wrong rather than a long consult.
 */
const MAX_BYTES = 24 * 1024 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
      const apiKey = process.env.AI_GATEWAY_API_KEY;
      if (!apiKey) {
        request.log.error('AI_GATEWAY_API_KEY is not configured');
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

      try {
        await withActor(request.actor, async (tx) => {
          await tx.query(`SELECT public.log_phi_disclosure($1, $2, $3, $4)`, [
            request.actor.userId,
            patientId,
            'ai:transcribe-audio',
            JSON.stringify({
              provider: `${MODEL} via ${new URL(TRANSCRIBE_URL).host}`,
              audio_bytes: file.size,
              content_type: file.type || 'audio/wav',
            }),
          ]);
        });
      } catch (err) {
        request.log.error({ err }, 'transcribe-audio: disclosure audit failed, refusing to send');
        return void response
          .status(500)
          .json({ error: 'Unable to record disclosure; request refused' });
      }

      const upstream = new FormData();
      upstream.append('model', MODEL);
      upstream.append('file', file, file.name || 'recording.wav');

      const res = await fetch(TRANSCRIBE_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: upstream,
      });

      if (!res.ok) {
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
        request.log.error(
          { status: res.status, detail: await res.text().catch(() => '') },
          'transcription gateway error',
        );
        return void response.status(502).json({ error: 'Transcription failed' });
      }

      const data = (await res.json()) as { text?: string };
      return void response.json({ text: data.text ?? '' });
    },
  );

  app.use(router);
}
