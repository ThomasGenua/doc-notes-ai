import { aiCapability, requireAccountCapability } from '../authz/accountCapabilities.js';
import { Router, type Express } from 'express';
import { config } from '../config.js';
import { boundaryPublicState, dataBoundaryRefusal } from './boundary.js';
import { patientConsentRefusal, requestConsentRefusal } from './consent.js';
import { authenticate, limiter, requirePaidSubscription } from '../middleware.js';
import { withActor } from '../db.js';
import { isAiFunction, resolveSpec, TYPED_NOTE_FUNCTIONS, type MessageContent } from './registry.js';
import { describeUpstreamFailure } from './upstreamFailure.js';
import { retainsSourceMarkers } from './noteImages.js';
import {
  AI_ASSISTANT_TIMEOUT_MS,
  AI_CHAT_TIMEOUT_MS,
  anthropicApiKey,
  anthropicMessagesUrl,
  anthropicModel,
  isProviderAvailabilityFailure,
  openAiApiKey,
  openAiChatUrl,
  providerHost,
} from './providers.js';

const GATEWAY = openAiChatUrl();

type ChatMessage = { role: string; content: unknown };

/**
 * Replaces the Deno edge functions. Two properties carried over deliberately
 * from the hardening work on those functions:
 *
 *   1. Every route is authenticated.
 *   2. The disclosure is recorded before the request leaves.
 *
 * AI Assistant (medical-chat) additionally: DeepSeek/primary first with an
 * extended timeout, Anthropic fallback on provider/transport failure only,
 * without exposing which provider answered.
 */
export function aiRoutes(app: Express): void {
  const router = Router();

  router.get('/ai/boundary', authenticate, requireAccountCapability('scribe'), limiter(30, 60_000), (_request, response) => {
    response.json(boundaryPublicState());
  });

  router.post('/ai/:function', authenticate, requireAccountCapability(aiCapability), requirePaidSubscription, limiter(60, 60_000), async (request, response) => {
      const { function: name } = request.params as { function: string };
      if (!isAiFunction(name)) {
        return void response.status(404).json({ error: 'No such function' });
      }

      const boundary = dataBoundaryRefusal();
      if (boundary) {
        return void response.status(503).json({ error: boundary });
      }

      const apiKey = openAiApiKey();
      const anthropicKey = anthropicApiKey();
      if ((!apiKey || !GATEWAY) && (name !== 'medical-chat' || !anthropicKey)) {
        request.log.error('AI providers are not configured');
        return void response.status(503).json({ error: 'AI service is not configured' });
      }

      const body = (request.body ?? {}) as Record<string, any>;
      const imageStructure = name === 'regenerate-soap-from-transcript' && body.source === 'image/upload';
      const imageNote = name === 'note-from-image' || imageStructure;
      const staff = request.actor.platformRole === 'admin_staff';
      const typedSpec = staff || imageStructure ? TYPED_NOTE_FUNCTIONS[name] : undefined;
      const spec = typedSpec ?? resolveSpec(name, body);

      // Staff may process written documentation, but cannot grant encounter consent.
      // Both transfers require explicit confirmation; clinicians also need the chart grant.
      const encounterConsent = !staff && (spec.requiresEncounterConsent || imageStructure);
      const missingConsent = requestConsentRefusal(body, Boolean(encounterConsent || imageNote));
      if (missingConsent) {
        return void response.status(403).json({ error: missingConsent });
      }

      const invalid = spec.validate?.(body);
      if (invalid) {
        return void response.status(400).json({ error: invalid });
      }

      if (encounterConsent) {
        const patientMissing = await patientConsentRefusal(request.actor, spec.patientIdFrom(body));
        if (patientMissing) {
          return void response.status(403).json({ error: patientMissing });
        }
      }

      if (spec.clinical && !config.AI_CLINICAL_FUNCTIONS_ENABLED) {
        return void response.status(403).json({
          error:
            'This deployment drafts documentation only. Clinical decision functions are disabled (AI_CLINICAL_FUNCTIONS_ENABLED).',
        });
      }

      // Server-side consultation ownership: never trust client ownership alone.
      const contextPatientId = typedSpec || imageNote ? spec.patientIdFrom(body) : name === 'medical-chat' && body.consultationContext?.patientId;
      if (contextPatientId) {
        const patientId = String(contextPatientId);
        try {
          const owned = await withActor(request.actor, async (tx) => {
            const result = await tx.query(
              `SELECT 1 FROM public.patients WHERE id = $1 AND physician_id = $2 LIMIT 1`,
              [patientId, request.actor.userId],
            );
            return (result.rowCount ?? 0) > 0;
          });
          if (!owned) {
            return void response.status(403).json({ error: 'Consultation context is not available for this account' });
          }
        } catch {
          request.log.error('consultation ownership check failed');
          return void response.status(500).json({ error: 'Unable to authorize consultation context' });
        }
      }

      const attachments = normalizeAttachments(body.attachments);
      if (attachments.error) {
        return void response.status(400).json({ error: attachments.error });
      }

      const userMessage = spec.buildUserMessage(body);
      if (isEmptyContent(userMessage) && attachments.items.length === 0) {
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
                provider: 'clinical-assistant',
                prompt_chars: contentLength(userMessage),
                attachment_count: name === 'note-from-image' ? body.pages.length : attachments.items.length,
              }),
            ],
          );
        });
      } catch {
        request.log.error('AI disclosure audit failed, refusing to send');
        return void response
          .status(500)
          .json({ error: 'Unable to record disclosure; request refused' });
      }

      const history = Array.isArray(body.messages) ? (body.messages as ChatMessage[]) : [];
      const isAssistant = name === 'medical-chat';
      const timeoutMs = isAssistant ? AI_ASSISTANT_TIMEOUT_MS : AI_CHAT_TIMEOUT_MS;
      const preferAnthropicForImages = isAssistant && attachments.items.length > 0;

      // Images: use Anthropic when configured (DeepSeek chat path is text-first).
      if (preferAnthropicForImages) {
        if (!anthropicKey) {
          return void response.status(503).json({
            error: 'Image analysis is temporarily unavailable. Try again without attachments, or contact support.',
          });
        }
        const anthropicResult = await callAnthropic({
          apiKey: anthropicKey,
          system: spec.systemPrompt,
          history,
          userText: typeof userMessage === 'string' ? userMessage : contentToText(userMessage),
          attachments: attachments.items,
          timeoutMs,
          stream: Boolean(spec.stream),
          log: request.log,
        });
        if (!anthropicResult.ok) {
          return void response.status(502).json({ error: 'AI service temporarily unavailable. Please try again shortly.' });
        }
        return void deliverAssistantResult(response, spec, anthropicResult);
      }

      let primaryError: unknown;
      let primaryStatus: number | null = null;

      if (apiKey && GATEWAY) {
        try {
          const upstream = await fetchWithTimeout(GATEWAY, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: spec.model,
              messages: [
                { role: 'system', content: spec.systemPrompt },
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
            }),
            timeoutMs,
          });

          if (upstream.ok) {
            if (spec.stream && upstream.body) {
              response.setHeader('Content-Type', 'text/event-stream');
              response.setHeader('Cache-Control', 'no-cache');
              response.setHeader('Connection', 'keep-alive');
              response.setHeader('X-Accel-Buffering', 'no');
              const { Readable } = await import('node:stream');
              const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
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
            if (imageNote && (typeof content !== 'string' || !content.trim() ||
              data.choices?.[0]?.finish_reason === 'length' || data.choices?.[0]?.finish_reason === 'content_filter' ||
              data.choices?.[0]?.message?.refusal)) {
              return void response.status(502).json({ error: 'AI did not return a complete result. Please try again.' });
            }
            if (imageStructure && !retainsSourceMarkers(body.note, content)) {
              return void response.status(502).json({ error: 'The draft omitted an uncertain reading. Check the transcription and try structuring it again.' });
            }
            if (!spec.json) return void response.json({ content });
            try {
              return void response.json(JSON.parse(stripFence(content)));
            } catch {
              return void response.json({ raw: content });
            }
          }

          primaryStatus = upstream.status;
          if (upstream.status === 429) {
            // Fall through to Anthropic when assistant; otherwise keep prior behaviour.
            if (!isAssistant || !anthropicKey) {
              return void response.status(429).json({ error: 'Rate limit exceeded. Please try again shortly.' });
            }
          } else if (upstream.status === 402 && !isAssistant) {
            return void response.status(402).json({ error: 'AI credits exhausted.' });
          } else {
            // Classification only: the gateway's free text may echo the clinical
            // content we sent it (see upstreamFailure.ts).
            request.log.error(imageNote ? { status: upstream.status } : await describeUpstreamFailure(upstream), 'AI gateway error');
            if (!isAssistant || !isProviderAvailabilityFailure(upstream.status) || !anthropicKey) {
              return void response.status(502).json({ error: 'AI service error' });
            }
          }
        } catch (err) {
          primaryError = err;
          request.log.error('AI primary provider failed');
          if (!isAssistant || !isProviderAvailabilityFailure(null, err) || !anthropicKey) {
            return void response.status(502).json({ error: 'AI service temporarily unavailable. Please try again shortly.' });
          }
        }
      } else if (!isAssistant || !anthropicKey) {
        return void response.status(503).json({ error: 'AI service is not configured' });
      }

      // Anthropic fallback for assistant availability failures only.
      if (isAssistant && anthropicKey && (isProviderAvailabilityFailure(primaryStatus, primaryError) || !apiKey || !GATEWAY || primaryStatus === 429)) {
        const anthropicResult = await callAnthropic({
          apiKey: anthropicKey,
          system: spec.systemPrompt,
          history,
          userText: typeof userMessage === 'string' ? userMessage : contentToText(userMessage),
          attachments: [],
          timeoutMs,
          stream: Boolean(spec.stream),
          log: request.log,
        });
        if (!anthropicResult.ok) {
          return void response.status(502).json({ error: 'AI service temporarily unavailable. Please try again shortly.' });
        }
        return void deliverAssistantResult(response, spec, anthropicResult);
      }

      return void response.status(502).json({ error: 'AI service temporarily unavailable. Please try again shortly.' });
  });

  app.use(router);
}

type Attachment = { mediaType: string; dataBase64: string; name?: string };

function normalizeAttachments(raw: unknown): { items: Attachment[]; error?: string } {
  if (raw == null) return { items: [] };
  if (!Array.isArray(raw)) return { items: [], error: 'Invalid attachments' };
  if (raw.length > 4) return { items: [], error: 'Too many attachments (max 4)' };
  const allowed = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']);
  const items: Attachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return { items: [], error: 'Invalid attachment' };
    const mediaType = String((item as any).mediaType || (item as any).type || '');
    const dataBase64 = String((item as any).dataBase64 || (item as any).data || '').replace(/^data:[^;]+;base64,/, '');
    if (!allowed.has(mediaType)) return { items: [], error: 'Unsupported file type. Use JPEG, PNG, WebP, GIF, or PDF.' };
    // ~4MB decoded limit per file
    const approxBytes = Math.floor((dataBase64.length * 3) / 4);
    if (approxBytes > 4 * 1024 * 1024) return { items: [], error: 'Each file must be 4 MB or smaller.' };
    if (!dataBase64) return { items: [], error: 'Empty attachment' };
    const attachment: Attachment = { mediaType, dataBase64 };
    if ((item as any).name) attachment.name = String((item as any).name).slice(0, 200);
    items.push(attachment);
  }
  return { items };
}

async function fetchWithTimeout(url: string, init: RequestInit & { timeoutMs: number }): Promise<Response> {
  const { timeoutMs, ...rest } = init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...rest, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callAnthropic(args: {
  apiKey: string;
  system: string;
  history: ChatMessage[];
  userText: string;
  attachments: Attachment[];
  timeoutMs: number;
  stream: boolean;
  log: { error: (...a: any[]) => void };
}): Promise<{ ok: true; content: string } | { ok: false }> {
  const content: Array<Record<string, unknown>> = [];
  for (const file of args.attachments) {
    if (file.mediaType.startsWith('image/')) {
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: file.mediaType, data: file.dataBase64 },
      });
    } else if (file.mediaType === 'application/pdf') {
      content.push({
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: file.dataBase64 },
      });
    }
  }
  if (args.userText.trim()) content.push({ type: 'text', text: args.userText });

  const messages = [
    ...args.history
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: String(m.content ?? '') })),
    { role: 'user' as const, content },
  ];

  try {
    const upstream = await fetchWithTimeout(anthropicMessagesUrl(), {
      method: 'POST',
      headers: {
        'x-api-key': args.apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: anthropicModel(),
        max_tokens: 4096,
        system: args.system,
        messages,
      }),
      timeoutMs: args.timeoutMs,
    });
    if (!upstream.ok) {
      args.log.error(await describeUpstreamFailure(upstream), 'Anthropic fallback error');
      return { ok: false };
    }
    const data = (await upstream.json()) as any;
    const text = Array.isArray(data.content)
      ? data.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n')
      : '';
    if (!text.trim()) return { ok: false };
    return { ok: true, content: text };
  } catch (err) {
    args.log.error({ err }, 'Anthropic fallback failed');
    return { ok: false };
  }
}

function deliverAssistantResult(
  response: import('express').Response,
  spec: { stream?: boolean; json?: boolean },
  result: { ok: true; content: string },
) {
  if (spec.stream) {
    response.setHeader('Content-Type', 'text/event-stream');
    response.setHeader('Cache-Control', 'no-cache');
    response.setHeader('Connection', 'keep-alive');
    response.setHeader('X-Accel-Buffering', 'no');
    // Synthesize OpenAI-compatible SSE so the existing client parser works.
    const payload = JSON.stringify({ choices: [{ delta: { content: result.content } }] });
    response.write(`data: ${payload}\n\n`);
    response.write('data: [DONE]\n\n');
    return void response.end();
  }
  if (!spec.json) return void response.json({ content: result.content });
  try {
    return void response.json(JSON.parse(stripFence(result.content)));
  } catch {
    return void response.json({ raw: result.content });
  }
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

function contentToText(content: MessageContent): string {
  if (typeof content === 'string') return content;
  return content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
}

// Silence unused import if tree-shaken oddly in older builds.
void providerHost;
