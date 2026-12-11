import { z } from 'zod';
import { isCareSetting } from '../ohip/settings.js';
import { searchOhip } from '../ohip/catalog.js';
import { aiCapability, requireAccountCapability } from '../authz/accountCapabilities.js';
import { Router, type Express } from 'express';
import { config } from '../config.js';
import { boundaryPublicState, dataBoundaryRefusal } from './boundary.js';
import { patientConsentRefusal, requestConsentRefusal } from './consent.js';
import { authenticate, limiter, requirePaidSubscription } from '../middleware.js';
import { withActor } from '../db.js';
import { isAiFunction, resolveSpec, TYPED_NOTE_FUNCTIONS, type MessageContent } from './registry.js';
import { AI_ASSISTANT_TIMEOUT_MS, AI_CHAT_TIMEOUT_MS, configuredProviders } from './providers.js';
import { ChatError, requestChat, type ChatRequest } from './chat.js';
import { withCodingReference } from './coding-reference.js';
import { formatAiResult } from './results.js';

const historyMessage = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.union([z.string(), z.array(z.discriminatedUnion('type', [
    z.object({ type: z.literal('text'), text: z.string() }),
    z.object({ type: z.literal('image_url'), image_url: z.object({ url: z.string() }) }),
    z.object({ type: z.literal('file'), file: z.object({ filename: z.string(), file_data: z.string() }) }),
  ]))]),
});

/** Authorization and consent precede a separate, durable disclosure for each processor. */
export function aiRoutes(app: Express): void {
  const router = Router();

  router.get('/ai/boundary', authenticate, requireAccountCapability('scribe'), limiter(30, 60_000), (request, response) => {
    response.json(boundaryPublicState(request.query.purpose === 'written-note' ? 'written-note' : 'recording'));
  });

  router.post('/ai/:function', authenticate, requireAccountCapability(aiCapability), requirePaidSubscription, limiter(60, 60_000), async (request, response) => {
    const { function: name } = request.params as { function: string };
    if (name === 'ohip-lookup') {
      const { query, type } = request.body ?? {};
      if (typeof query !== 'string' || !query.trim()) return void response.status(400).json({ error: 'A search term is required' });
      return void response.json({ results: searchOhip(type === 'fee' ? 'fee' : 'diagnostic', query).slice(0, 50) });
    }
    if (!isAiFunction(name)) {
      return void response.status(404).json({ error: 'No such function' });
    }

    const boundary = dataBoundaryRefusal();
    if (boundary) {
      return void response.status(503).json({ error: boundary });
    }

    if (!configuredProviders().length) {
      return void response.status(503).json({ error: 'AI service is not configured' });
    }

    const body = (request.body ?? {}) as Record<string, any>;
    const imageStructure = name === 'regenerate-soap-from-transcript' && body.source === 'image/upload';
    const writtenStructure = name === 'regenerate-soap-from-transcript' && (imageStructure || body.source === 'written-note');
    const imageNote = name === 'note-from-image' || imageStructure;
    const photoReview = body.source === 'image/upload' && (name === 'refine-note' || name === 'diarize-transcript');
    const staff = request.actor.platformRole === 'admin_staff';
    const typedSpec = staff || writtenStructure ? TYPED_NOTE_FUNCTIONS[name] : undefined;
    const spec = typedSpec ?? resolveSpec(name, body);
    const writtenSource = imageNote || photoReview ? 'image/upload'
      : writtenStructure || (staff && typedSpec) ? 'written-note' : undefined;

    // Both written-page transfers need explicit confirmation. Clinicians also need the chart grant.
    const encounterConsent = !staff && (spec.requiresEncounterConsent || writtenStructure);
    const missingConsent = requestConsentRefusal(body, Boolean(encounterConsent || imageNote));
    if (missingConsent) {
      return void response.status(403).json({ error: missingConsent });
    }

    const invalid = spec.validate?.(body);
    if (invalid) {
      return void response.status(400).json({ error: invalid });
    }

    if (encounterConsent) {
      const purpose = writtenStructure || imageNote ? 'written-note' : (name === 'ai-coding-suggestions' || photoReview) ? 'note-content' : 'recording';
      const patientMissing = await patientConsentRefusal(request.actor, spec.patientIdFrom(body), purpose);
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
        request.log.error('ai_ownership_check_failed');
        return void response.status(500).json({ error: 'Unable to authorize consultation context' });
      }
    }

    const attachments = normalizeAttachments(body.attachments);
    if (attachments.error) {
      return void response.status(400).json({ error: attachments.error });
    }

    const setting = isCareSetting(body.setting) ? body.setting : 'office';
    const userMessage = spec.buildUserMessage(body);
    if (isEmptyContent(userMessage) && attachments.items.length === 0) {
      return void response.status(400).json({ error: 'Nothing to send' });
    }

    const messages: ChatRequest['messages'] = [];
    for (const m of Array.isArray(body.messages) ? body.messages : []) {
      const parsed = historyMessage.safeParse(m);
      if (!parsed.success) return void response.status(400).json({ error: 'Invalid conversation history' });
      messages.push(parsed.data);
    }
    let content = userMessage;
    if (attachments.items.length) {
      const blocks = typeof content === 'string' ? (content.trim() ? [{ type: 'text' as const, text: content }] : []) : content;
      content = [...blocks, ...attachments.items.map(attachmentBlock)];
    }
    messages.push({ role: 'user', content });

    const client = new AbortController();
    const onClose = () => client.abort();
    response.once('close', onClose);
    try {
      const result = await requestChat({ ...spec, systemPrompt: withCodingReference(spec, userMessage, setting), messages, requireCompleteText: imageNote }, {
        signal: client.signal, log: request.log,
        timeoutMs: name === 'medical-chat' ? AI_ASSISTANT_TIMEOUT_MS : AI_CHAT_TIMEOUT_MS,
        beforeSend: provider => withActor(request.actor, tx => tx.query(
          'SELECT public.log_phi_disclosure($1, $2, $3, $4)',
          [request.actor.userId, spec.patientIdFrom(body), `ai:${name}`, JSON.stringify({
            ...(writtenSource && { source: writtenSource }),
            provider, prompt_chars: contentLength(userMessage),
            attachment_count: name === 'note-from-image' ? body.pages.length : attachments.items.length,
          })],
        )),
        ...(spec.stream && { write: (frame: string) => {
          if (!response.headersSent) {
            response.set({
              'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
              Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
            });
          }
          response.write(frame);
        } }),
      });
      if (spec.stream) return void response.end();
      return void response.json(formatAiResult(spec, result, request.log, { reviewedImageText: imageStructure ? body.note : undefined, setting }));
    } catch (error) {
      if (client.signal.aborted) return;
      request.log.warn('ai_request_failed');
      if (response.headersSent) return void response.destroy();
      if (error instanceof ChatError) return void response.status(error.status).json({ error: error.message });
      return void response.status(502).json({ error: 'AI service returned an invalid response' });
    } finally {
      response.off('close', onClose);
    }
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

function attachmentBlock(file: Attachment): Exclude<MessageContent, string>[number] {
  const url = `data:${file.mediaType};base64,${file.dataBase64}`;
  if (file.mediaType === 'application/pdf') {
    return { type: 'file', file: { filename: file.name || 'attachment.pdf', file_data: url } };
  }
  return { type: 'image_url', image_url: { url } };
}

function isEmptyContent(content: MessageContent): boolean {
  return typeof content === 'string' ? content.trim().length === 0 : content.length === 0;
}

function contentLength(content: MessageContent): number {
  return typeof content === 'string'
    ? content.length
    : content.reduce((sum, block) => sum + (block.type === 'text' ? block.text.length : 0), 0);
}
