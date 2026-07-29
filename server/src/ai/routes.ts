import type { FastifyInstance } from 'fastify';
import { withActor } from '../db.js';
import { isAiFunction, resolveSpec, type MessageContent } from './registry.js';

const GATEWAY = process.env.AI_GATEWAY_URL ?? 'https://ai.gateway.lovable.dev/v1/chat/completions';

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
export async function aiRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', app.authenticate);

  app.post('/ai/:function', {
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    handler: async (request, reply) => {
      const { function: name } = request.params as { function: string };
      if (!isAiFunction(name)) {
        return reply.status(404).send({ error: 'No such function' });
      }

      const apiKey = process.env.AI_GATEWAY_API_KEY;
      if (!apiKey) {
        request.log.error('AI_GATEWAY_API_KEY is not configured');
        return reply.status(503).send({ error: 'AI service is not configured' });
      }

      const body = (request.body ?? {}) as Record<string, any>;
      const spec = resolveSpec(name, body);
      const userMessage = spec.buildUserMessage(body);

      if (isEmptyContent(userMessage)) {
        return reply.status(400).send({ error: 'Nothing to send' });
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
        return reply
          .status(500)
          .send({ error: 'Unable to record disclosure; request refused' });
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
          return reply.status(429).send({ error: 'Rate limit exceeded. Please try again shortly.' });
        }
        if (upstream.status === 402) {
          return reply.status(402).send({ error: 'AI credits exhausted.' });
        }
        request.log.error(
          { status: upstream.status, detail: await upstream.text() },
          'AI gateway error',
        );
        return reply.status(502).send({ error: 'AI service error' });
      }

      if (spec.stream && upstream.body) {
        return reply
          .header('Content-Type', 'text/event-stream')
          .header('Cache-Control', 'no-cache')
          .send(upstream.body);
      }

      const data = (await upstream.json()) as any;

      if (spec.tool) {
        const args = data.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
        if (!args) return reply.status(502).send({ error: 'AI did not return the expected result' });
        try {
          return reply.send(JSON.parse(args));
        } catch {
          return reply.status(502).send({ error: 'AI returned malformed tool arguments' });
        }
      }

      const content = data.choices?.[0]?.message?.content ?? '';

      if (!spec.json) return reply.send({ content });

      try {
        return reply.send(JSON.parse(stripFence(content)));
      } catch {
        // Models occasionally return prose despite response_format. Surface the
        // raw content rather than a parse error so the caller can decide.
        return reply.send({ raw: content });
      }
    },
  });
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
