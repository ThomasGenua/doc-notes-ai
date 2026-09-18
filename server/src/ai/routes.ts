import { Router, type Express } from 'express';
import { config } from '../config.js';
import { boundaryPublicState, dataBoundaryRefusal } from './boundary.js';
import { patientConsentRefusal, requestConsentRefusal } from './consent.js';
import { authenticate, limiter, requirePaidSubscription } from '../middleware.js';
import { withActor } from '../db.js';
import { isAiFunction, resolveSpec, type MessageContent } from './registry.js';
import { openAiApiKey, openAiChatUrl } from './providers.js';

const GATEWAY = openAiChatUrl();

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

  router.get('/ai/boundary', authenticate, limiter(30, 60_000), (_request, response) => {
    response.json(boundaryPublicState());
  });

  router.post('/ai/:function', authenticate, requirePaidSubscription, limiter(60, 60_000), async (request, response) => {
      const { function: name } = request.params as { function: string };
      if (!isAiFunction(name)) {
        return void response.status(404).json({ error: 'No such function' });
      }

      const boundary = dataBoundaryRefusal();
      if (boundary) {
        return void response.status(503).json({ error: boundary });
      }

      const apiKey = openAiApiKey();
      if (!apiKey || !GATEWAY) {
        request.log.error('OPENAI_API_KEY or AI_GATEWAY_URL is not configured');
        return void response.status(503).json({ error: 'AI service is not configured' });
      }

      const body = (request.body ?? {}) as Record<string, any>;
      const spec = resolveSpec(name, body);

      const missingConsent = requestConsentRefusal(body, Boolean(spec.requiresEncounterConsent));
      if (missingConsent) {
        return void response.status(403).json({ error: missingConsent });
      }

      if (spec.requiresEncounterConsent) {
        const patientMissing = await patientConsentRefusal(request.actor, spec.patientIdFrom(body));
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

      const userMessage = spec.buildUserMessage(body);

      if (isEmptyContent(userMessage)) {
        return void response.status(400).json({ error: 'Nothing to send' });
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
                provider: `${spec.model} via ${new URL(GATEWAY).host}`,
                prompt_chars: contentLength(userMessage),
              }),
            ],
          );
        });
      } catch (err) {
        request.log.error({ err }, `${name}: disclosure audit failed, refusing to send`);
        return void response
          .status(500)
          .json({ error: 'Unable to record disclosure; request refused' });
      }

      const upstream = await fetch(GATEWAY, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: spec.model,
          messages: [
            { role: 'system', content: spec.systemPrompt },
            ...(Array.isArray(body.messages) ? body.messages : []),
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
        }),
      });

      if (!upstream.ok) {
        // Pass through the two the frontend already handles specially; collapse
        // everything else so gateway internals are not echoed to the client.
        if (upstream.status === 429) {
          return void response.status(429).json({ error: 'Rate limit exceeded. Please try again shortly.' });
        }
        if (upstream.status === 402) {
          return void response.status(402).json({ error: 'AI credits exhausted.' });
        }
        request.log.error(
          { status: upstream.status, detail: await upstream.text() },
          'AI gateway error',
        );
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

      try {
        return void response.json(JSON.parse(stripFence(content)));
      } catch {
        // Models occasionally return prose despite response_format. Surface the
        // raw content rather than a parse error so the caller can decide.
        return void response.json({ raw: content });
      }
  });

  app.use(router);
}

function stripFence(content: string): string {
  return content.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '').trim();
}

function isEmptyContent(content: MessageContent): boolean {
  return typeof content === 'string' ? content.trim().length === 0 : content.length === 0;
}

function contentLength(content: MessageContent): number {
  return typeof content === 'string'
    ? content.length
    : content.reduce((sum, block) => sum + (block.type === 'text' ? block.text.length : 0), 0);
}
