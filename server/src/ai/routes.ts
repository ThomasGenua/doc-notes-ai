import { z } from 'zod';
import { aiFeeReview } from '../billing/ohip-suggestions.js';
import { evidencePrompt, supportedFees } from '../billing/ohip-evidence.js';
import { cptCode, signedReview, supportedSuggestions, usBillingEnabled, auditReview } from './usSignedReview.js';
import { US_SIGNED_CODING_PROMPT } from './codingJurisdiction.js';
import { Router, type Express } from 'express';
import { config } from '../config.js';
import { dataBoundaryRefusal, gatewayUrl } from './boundary.js';
import { deepseekApiKey } from './providers.js';
import { patientConsentRefusal, requestConsentRefusal } from './consent.js';
import { authenticate, limiter } from '../middleware.js';
import { withActor } from '../db.js';
import { isAiFunction, resolveSpec, type MessageContent } from './registry.js';
import { describeUpstreamFailure } from './upstreamFailure.js';
import { routeForTransfer, unavailableProvider } from './legacy-egress.js';
import { usChat, type ChatBody } from './us-adapters.js';
import { practiceBoundary } from './us-boundary.js';
import { practiceCodingJurisdiction } from './practiceJurisdiction.js';
import { terminologyHint } from '../terminology/routes.js';
import { documentationPreferencePrompt } from '../documentation/preferences.js';
import { intakePrompt, savedIntakePrompt } from '../clinical/connected/intake.js';
import { WorkflowError } from '../clinical/connected/shared.js';
import { accountAccess, aiEntryRefusal, aiSpendRefusal } from '../billing/access.js';

// One resolution of the gateway URL for every caller (boundary.ts). The `??`
// this replaced kept an empty AI_GATEWAY_URL — what docker-compose passes when
// the variable is unset — and then failed on `new URL('')`, while the boundary
// check reported the default host. Same answer everywhere now.
const GATEWAY = gatewayUrl();

/**
 * Replaces the Deno edge functions. Two properties carried over deliberately
 * from the hardening work on those functions:
 *
 *   1. Every route is authenticated. The originals ran with verify_jwt = false
 *      and no code-level check, so anyone holding a URL could submit patient
 *      information to a third-party model.
 *   2. The disclosure is recorded before the request leaves, and if it cannot
 *      be recorded the request does not leave. Sending PHI to an external
 *      processor without an audit entry is the failure this prevents.
 */
export function aiRoutes(app: Express): void {
  const router = Router();

  /**
   * The AI boundary and consent notice the scribe reads before it may record.
   *
   * What this returns is `boundaryPublicState()`: the consent notice text, the
   * consent kind, the gateway host and the operator acknowledgement flag. No
   * patient data, no identifiers, no model call and no upstream cost — it is a
   * configuration read.
   *
   * The scribe cannot record AI-processing consent without it, so a 429 here
   * blocks a clinical consent gate instead of shedding expensive work. The old
   * 30/minute was chosen with the same intent as the AI functions' 60/minute
   * and turned out to be lower than the app's own call pattern: a local
   * Playwright trace of one visit entry on 2026-11-28 saw 34 requests, of which
   * the last 4 were refused and left the consent checkbox disabled.
   *
   * 120/minute is above what the UI needs now that the client deduplicates and
   * caches the read, and abuse is still bounded by `authenticate` and the
   * global authenticated limiter that stacks with this one (see
   * `globalLimiters` in ../middleware.ts). See docs/ai-boundary-and-consent.md.
   */
  router.get('/ai/boundary', authenticate, limiter(120, 60_000), async (request, response) => {
    response.json(practiceBoundary(await practiceCodingJurisdiction(request.actor)));
  });

  router.post('/ai/:function', authenticate, limiter(60, 60_000), async (request, response) => {
      const { function: name } = request.params as { function: string };
      if (!isAiFunction(name)) {
        return void response.status(404).json({ error: 'No such function' });
      }

      // Every function here is a model call the operator pays for, and none of
      // them asked whether the account may spend on one: any signed-in
      // account could, subscribed or not. Asked first, so an account whose
      // trial has ended is told that, not that a consent is missing.
      const access = await accountAccess(request.actor.userId);
      const unpaid = aiEntryRefusal(access);
      if (unpaid) {
        return void response.status(unpaid.status).json(unpaid.body);
      }

      const jurisdiction = await practiceCodingJurisdiction(request.actor);
      const usRoute = await routeForTransfer(request.actor, jurisdiction, 'chat');
      const boundary = !usRoute && dataBoundaryRefusal();
      if (boundary) return void response.status(503).json({ error: boundary });
      // Without an explicit AI_GATEWAY_URL the DeepSeek direct path is the chat
      // provider (AGENTS.md 'Model providers'), so its key authorises the call.
      const apiKey = process.env.AI_GATEWAY_API_KEY?.trim()
        || (process.env.AI_GATEWAY_URL?.trim() ? '' : deepseekApiKey());
      if (!usRoute && !apiKey) return void response.status(503).json({ error: 'AI service is not configured' });

      let body = (request.body ?? {}) as Record<string, any>;
      let fees: Awaited<ReturnType<typeof aiFeeReview>> | undefined;
      if (name === 'ohip-fee-review') {
        // Refuse before reading a signed chart on documentation-only deployments.
        if (!config.AI_CLINICAL_FUNCTIONS_ENABLED) return void response.status(403).json({ error: 'AI fee review is disabled.' });
        if (jurisdiction !== 'CA' || usRoute) return void response.sendStatus(404);
        try {
          fees = await aiFeeReview(request.actor, body);
        } catch (err) {
          if (err instanceof WorkflowError) return void response.status(err.status).json({ error: err.message });
          throw err;
        }
        body = { patientId: fees.patientId, aiConsent: true, candidates: evidencePrompt(fees.matches) };
      }
      let usCoding: { note: string; candidates: string[] } | undefined;
      if (name === 'ai-coding-suggestions' && jurisdiction === 'US') {
        if (!usBillingEnabled()) return void response.sendStatus(404);
        const parsed = z.object({ noteId: z.uuid(), candidates: z.array(cptCode).max(20), aiConsent: z.literal(true) }).strict().safeParse(body);
        if (!parsed.success) return void response.status(400).json({ error: 'A signed note and CPT candidates are required.' });
        const saved = await withActor(request.actor, async tx => {
          const row = await signedReview(tx, request.actor, parsed.data.noteId);
          if (row) await auditReview(tx, request.actor, row.note_id, row.patient_id, 'view', 'suggestions_requested', row.revision);
          return row;
        });
        if (!saved) return void response.sendStatus(404);
        usCoding = { note: saved.notes, candidates: parsed.data.candidates };
        body = { patientId: saved.patient_id, aiConsent: true, noteText: saved.notes };
      }
      const spec = resolveSpec(name, body, jurisdiction);

      const missingConsent = requestConsentRefusal(body, Boolean(spec.requiresEncounterConsent));
      if (missingConsent) {
        return void response.status(403).json({ error: missingConsent });
      }

      if (spec.requiresEncounterConsent) {
        const patientId = spec.patientIdFrom(body);

        // Naming the patient is not optional here. The consent check used to
        // apply only "when a patient is named", so a caller could decline to
        // name one and skip it — on functions whose entire purpose is to send
        // an encounter, which always has a patient. What was left was
        // `aiConsent: true`, a boolean the client sets about itself, and the
        // disclosure was then filed against nobody, so nothing downstream
        // could find it either. Every /ai function is reachable with a session
        // token and a curl.
        //
        // The one real no-patient case, previewing a note style on an invented
        // transcript, is its own function with the transcript held server-side
        // — so it cannot carry an encounter, rather than promising not to.
        if (!patientId) {
          return void response.status(403).json({
            error:
              'This call sends encounter content to an AI processor and must identify ' +
              'the patient it belongs to, so their recorded consent can be checked.',
          });
        }

        const patientMissing = await patientConsentRefusal(request.actor, patientId);
        if (patientMissing) {
          return void response.status(403).json({ error: patientMissing });
        }
      }

      // The boundary, enforced where it counts. The pilot gate hides screens;
      // this refuses the call itself, because every /ai function is reachable
      // with nothing but a session token whatever the UI shows. Refused before
      // the disclosure is recorded — nothing is disclosed by a refusal.
      if (spec.clinical && !config.AI_CLINICAL_FUNCTIONS_ENABLED) {
        return void response.status(403).json({
          error:
            'This deployment drafts documentation only. Clinical decision functions are disabled (AI_CLINICAL_FUNCTIONS_ENABLED).',
        });
      }

      // Rejected before the disclosure is recorded, because nothing has been
      // disclosed: a body this malformed never reaches the gateway. Falling
      // back to a default shape instead would hand back a plausible note that
      // silently ignored the template or language the clinician chose.
      const invalid = spec.validate?.(body);
      if (invalid) {
        return void response.status(400).json({ error: invalid });
      }

      let userMessage = usCoding ? JSON.stringify({ signedNote: usCoding.note, cptCandidates: usCoding.candidates }) : spec.buildUserMessage(body);
      if (body.intakeSelection != null && body.intakeNoteId != null) return void response.status(400).json({ error: 'Choose either a saved note context or an appointment intake, not both.' });
      if (body.intakeSelection != null) {
        if (!['voice-to-note', 'refine-note', 'verify-note-grounding'].includes(name) || typeof userMessage !== 'string') return void response.status(400).json({ error: 'Intake selection is supported only when drafting, reviewing or revising a visit note.' });
        if (!body.appointmentId || body.appointmentId !== body.intakeSelection.appointmentId) return void response.status(400).json({ error: 'Intake must match the appointment being documented.' });
        try { userMessage += await intakePrompt(request.actor, spec.patientIdFrom(body)!, body.intakeSelection); }
        catch (error) { return void response.status(error instanceof WorkflowError ? error.status : 503).json({ error: 'The selected patient intake could not be verified. Reload it before drafting.' }); }
      }
      if (body.intakeNoteId != null) {
        if (!['refine-note', 'regenerate-soap-from-transcript', 'verify-note-grounding'].includes(name) || typeof userMessage !== 'string') return void response.status(400).json({ error: 'Saved intake context is supported only when reviewing or revising a saved note.' });
        try { userMessage += await savedIntakePrompt(request.actor, spec.patientIdFrom(body)!, body.intakeNoteId); }
        catch (error) { return void response.status(error instanceof WorkflowError ? error.status : 503).json({ error: 'The saved note intake context could not be verified. Reload the note before revising.' }); }
      }
      if (name === 'voice-to-note' && typeof userMessage === 'string') {
        try { userMessage += await documentationPreferencePrompt(request.actor, body); }
        catch {
          return void response.status(503).json({ error: 'Could not load approved documentation preferences. Retry before drafting.' });
        }
      }
      if (name === 'voice-to-note' && typeof userMessage === 'string') {
        const terms = await terminologyHint(request.actor, typeof body.noteLanguage === 'string' ? body.noteLanguage : null);
        if (terms) userMessage += '\n\nClinician spelling preferences (use only for facts supported by the source; never add facts to use these terms):\n' + terms;
      }

      if (isEmptyContent(userMessage)) {
        return void response.status(400).json({ error: 'Nothing to send' });
      }

      const history = readHistory(body, Boolean(spec.acceptsHistory));
      if (typeof history === 'string') {
        return void response.status(400).json({ error: history });
      }

      // Counted last, once nothing else can refuse the request, and before the
      // disclosure is written: a trial that has used its allowance sends
      // nothing, so nothing is recorded as sent.
      const overAllowance = await aiSpendRefusal(request.actor.userId, access);
      if (overAllowance) {
        return void response.status(overAllowance.status).json(overAllowance.body);
      }

      try {
        await withActor(request.actor, async (tx) => {
          await tx.query(
            `SELECT public.log_phi_disclosure($1, $2, $3, $4)`,
            [
              request.actor.userId,
              spec.patientIdFrom(body),
              `ai:${name}`,
              JSON.stringify({
                provider: usRoute?.id ?? `${spec.model} via ${new URL(GATEWAY).host}`,
                // Every character that leaves, not just the ones this
                // function composed. History used to be spread into the
                // request without ever being counted, so the audit understated
                // a chat disclosure by the whole conversation behind it.
                prompt_chars:
                  contentLength(userMessage) +
                  history.reduce((sum, m) => sum + m.content.length, 0),
              }),
            ],
          );
        });
      } catch (err) {
        request.log.error({ err, function: name }, 'disclosure audit failed, refusing to send');
        return void response
          .status(500)
          .json({ error: 'Unable to record disclosure; request refused' });
      }

      const chatBody = {
        model: spec.model,
        messages: [
          { role: 'system', content: usCoding ? US_SIGNED_CODING_PROMPT : spec.systemPrompt },
          ...history,
          { role: 'user', content: userMessage },
        ],
        ...(spec.stream ? { stream: true } : {}),
        ...(spec.json ? { response_format: { type: 'json_object' } } : {}),
        ...(spec.tool
          ? {
              tools: [{ type: 'function', function: spec.tool }],
              tool_choice: { type: 'function', function: { name: spec.tool.name } },
            }
          : {}),
      } satisfies ChatBody;
      const signal = AbortSignal.timeout(120_000);
      let upstream: Response;
      if (usRoute) {
        try { upstream = await usChat(usRoute, chatBody, signal); }
        catch { await unavailableProvider(request.actor, 'chat', usRoute.id); return; }
        if (upstream.status === 401 || upstream.status === 403) {
          await upstream.body?.cancel();
          await unavailableProvider(request.actor, 'chat', usRoute.id);
          return;
        }
        if (upstream.status === 422) {
          return void response.status(422).json({error:'The selected US provider cannot process this input format.'});
        }
      } else {
        upstream = await fetch(GATEWAY, {
          method: 'POST', signal, headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(chatBody),
        });
      }

      if (!upstream.ok) {
        // Pass through the two the frontend already handles specially; collapse
        // everything else so gateway internals are not echoed to the client.
        if (upstream.status === 429) {
          return void response.status(429).json({ error: 'Rate limit exceeded. Please try again shortly.' });
        }
        if (upstream.status === 402) {
          return void response.status(402).json({ error: 'AI credits exhausted.' });
        }
        request.log.error(usRoute ? {provider:usRoute.id,status:upstream.status} : await describeUpstreamFailure(upstream), 'AI gateway error');
        return void response.status(502).json({ error: 'AI service error' });
      }

      if (spec.stream && upstream.body) {
        response.setHeader('Content-Type', 'text/event-stream');
        response.setHeader('Cache-Control', 'no-cache');
        response.setHeader('Connection', 'keep-alive');
        // Nginx and similar buffer proxied responses by default, which holds a
        // token stream until the whole answer is ready and defeats the point of
        // streaming it. Fastify never needed this because it wrote the socket
        // directly in dev; a deployed Express sits behind a proxy far more often.
        response.setHeader('X-Accel-Buffering', 'no');

        // fetch() gives a web ReadableStream; the response is a Node writable.
        // Readable.fromWeb bridges them and propagates backpressure, which
        // matters here because the client is a browser reading token by token
        // and the gateway will happily outrun it.
        const { Readable } = await import('node:stream');
        const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);

        // If the client navigates away mid-answer, stop pulling from the
        // gateway rather than draining a stream nobody is reading.
        response.on('close', () => nodeStream.destroy());

        // The provider hanging up mid-answer, or the two-minute limit above
        // running out during one. pipe() does not forward an error and nothing
        // else listens for it, so either of those ended the whole API. The
        // connection is cut rather than closed: closing it politely would show
        // half an answer as if it were all of it.
        nodeStream.on('error', (err) => {
          request.log.error({ err, function: name }, 'the answer was cut off');
          response.destroy();
        });

        nodeStream.pipe(response);
        return;
      }

      const data = (await upstream.json()) as any;

      if (spec.tool) {
        const args = data.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
        if (!args) return void response.status(502).json({ error: 'AI did not return the expected result' });
        try {
          return void response.json(JSON.parse(args));
        } catch {
          return void response.status(502).json({ error: 'AI returned malformed tool arguments' });
        }
      }

      const content = data.choices?.[0]?.message?.content ?? '';

      if (!spec.json) return void response.json({ content });

      if (fees) {
        let result: unknown;
        try { result = JSON.parse(stripFence(content)); } catch { result = null; }
        const matches = supportedFees(result, fees.matches);
        if (!matches) return void response.status(502).json({ error: 'Fee review could not be verified.' });
        try {
          await aiFeeReview(request.actor, request.body, true);
        } catch (err) {
          if (err instanceof WorkflowError) return void response.status(err.status).json({ error: err.message });
          throw err;
        }
        return void response.json({ matches });
      }

      try {
        const parsed = JSON.parse(stripFence(content));
        if (usCoding) return void response.json({ suggestions: supportedSuggestions(parsed, usCoding.note, usCoding.candidates) });
        return void response.json(spec.postProcess ? spec.postProcess(parsed) : parsed);
      } catch {
        // Models occasionally return prose despite response_format. Surface the
        // raw content rather than a parse error so the caller can decide.
        if (usCoding) return void response.status(502).json({ error: "Coding suggestions could not be read." });
        return void response.json({ raw: content });
      }
  });

  app.use(router);
}

function stripFence(content: string): string {
  return content.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '').trim();
}

interface HistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * The prior turns of a conversation, or the reason this request may not have
 * any. Returns a string to refuse, an array to proceed.
 *
 * `body.messages` was spread into the gateway request for every function, with
 * no spec involved and no shape checked. Three things followed:
 *
 *   The content skipped every gate. `validate`, the "nothing to send" check
 *   and `buildUserMessage` all operate on the fields a spec knows about;
 *   anything in `messages` went around them.
 *
 *   The disclosure audit understated what was sent, because `prompt_chars`
 *   counted only the composed message. On a system whose audit log is the
 *   record of what left the country, that is the log being wrong, not merely
 *   incomplete.
 *
 *   Any role could be supplied, including a second `system` turn placed after
 *   the real one — on functions whose entire safety story is a fixed
 *   instruction ("never invent findings", "documentation only").
 *
 * A function that does not hold conversations is refused rather than quietly
 * stripped. Only `medical-chat` has history to carry, so anything else sending
 * it is a client doing something it does not understand, and dropping the
 * field silently would hide that from whoever wrote it.
 */
function readHistory(
  body: Record<string, unknown>,
  acceptsHistory: boolean,
): HistoryTurn[] | string {
  if (body.messages === undefined || body.messages === null) return [];

  if (!acceptsHistory) {
    return 'This function does not take a conversation. Remove `messages`.';
  }
  if (!Array.isArray(body.messages)) {
    return '`messages` must be an array of prior turns.';
  }

  const turns: HistoryTurn[] = [];
  for (const raw of body.messages) {
    const turn = raw as { role?: unknown; content?: unknown };
    // 'system' is deliberately not accepted. The system prompt belongs to the
    // spec, and a caller-supplied one placed after it is an instruction to
    // ignore the first.
    if (turn?.role !== 'user' && turn?.role !== 'assistant') {
      return 'Each entry in `messages` needs a role of "user" or "assistant".';
    }
    if (typeof turn.content !== 'string') {
      return 'Each entry in `messages` needs string content.';
    }
    turns.push({ role: turn.role, content: turn.content });
  }
  return turns;
}

function isEmptyContent(content: MessageContent): boolean {
  return typeof content === 'string' ? content.trim().length === 0 : content.length === 0;
}

function contentLength(content: MessageContent): number {
  return typeof content === 'string'
    ? content.length
    : content.reduce((sum, block) => sum + (block.type === 'text' ? block.text.length : 0), 0);
}
