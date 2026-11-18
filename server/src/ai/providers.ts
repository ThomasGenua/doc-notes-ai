/**
 * Server-only AI provider configuration.
 *
 * GPTDoc treats notes as PHI, so the default drafting provider is a *local*
 * LM Studio Qwen endpoint: clinical text stays on the clinician's machine
 * unless an operator explicitly points the deployment at a hosted endpoint.
 * Three canonical environment variables control the chat path:
 *
 *   AI_BASE_URL — OpenAI-compatible base URL. The client POSTs to
 *                 `${AI_BASE_URL}/chat/completions`. Defaults to a local
 *                 LM Studio instance (http://127.0.0.1:1234/v1).
 *   AI_MODEL    — the model to request. Defaults to the local Qwen model.
 *   AI_API_KEY  — the bearer key for that endpoint. Defaults to LM Studio's
 *                 placeholder key.
 *
 * Legacy names — AI_GATEWAY_URL, AI_GATEWAY_API_KEY, DEEPSEEK_API_KEY,
 * OPENAI_API_KEY — are still honoured so existing hosted deployments keep
 * working, but they no longer supply the default. An unconfigured deployment
 * drafts locally, never against a US-hosted API by default.
 *
 * Transcription is a different endpoint (/v1/audio/transcriptions) and is
 * configured separately in ai/transcribe.ts; it is deliberately not folded
 * into the chat path here.
 */
const LM_STUDIO_BASE_URL = 'http://127.0.0.1:1234/v1';
const LM_STUDIO_MODEL = 'qwen3.8-9b-distill';
const LM_STUDIO_KEY = 'lm-studio';

/** Default timeout for a single non-streaming chat completion. */
export const AI_CHAT_TIMEOUT_MS = 45_000;

/** Append /chat/completions to a base URL without double-stacking the suffix. */
function chatCompletionsPath(base: string): string {
  const trimmed = base.replace(/\/+$/, '');
  return /\/chat\/completions$/.test(trimmed) ? trimmed : `${trimmed}/chat/completions`;
}

/**
 * The full chat-completions URL. `AI_BASE_URL` is the canonical name; the
 * legacy `AI_GATEWAY_URL` is honoured as an already-complete URL so existing
 * deployments are unchanged when they pin one.
 */
export function chatCompletionsUrl(): string {
  const base = process.env.AI_BASE_URL?.trim();
  if (base) return chatCompletionsPath(base);
  const legacy = process.env.AI_GATEWAY_URL?.trim();
  if (legacy) return legacy;
  return chatCompletionsPath(LM_STUDIO_BASE_URL);
}

/** The model every chat function requests unless an operator overrides it. */
export function chatModel(): string {
  return process.env.AI_MODEL?.trim() || LM_STUDIO_MODEL;
}

/**
 * The model for the "pro" tier (grounding audits, follow-up extraction,
 * evidence search) — the functions where a changed dose or a flipped laterality
 * must be noticed. Defaults to `AI_MODEL`, so a local single-model deployment
 * uses the same Qwen model for both tiers; a deployment with a distinct
 * stronger model sets `AI_PRO_MODEL`.
 */
export function chatProModel(): string {
  return process.env.AI_PRO_MODEL?.trim() || chatModel();
}

/**
 * The bearer key for the chat endpoint. `lm-studio` is the placeholder the
 * local server accepts; a real key is required for any hosted endpoint.
 */
export function chatApiKey(): string {
  return (
    process.env.AI_API_KEY?.trim()
    || process.env.AI_GATEWAY_API_KEY?.trim()
    || process.env.DEEPSEEK_API_KEY?.trim()
    || process.env.OPENAI_API_KEY?.trim()
    || LM_STUDIO_KEY
  );
}

/** True for failures that warrant switching providers — not ordinary content issues. */
export function isProviderAvailabilityFailure(status: number | null, err?: unknown): boolean {
  if (err) {
    const name = err instanceof Error ? err.name : '';
    const message = err instanceof Error ? err.message : String(err);
    if (name === 'AbortError' || /aborted|timeout|ECONNRESET|ENOTFOUND|ECONNREFUSED|fetch failed|network/i.test(message)) {
      return true;
    }
  }
  if (status == null) return true;
  return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionOptions {
  messages: ChatMessage[];
  model?: string;
  temperature?: number;
  timeoutMs?: number;
  /** Optional request logger for structured error reporting (pino). */
  log?: { error: (obj: unknown, msg: string) => void };
}

/** A clear, client-safe error for a chat call that did not complete. */
export class ChatClientError extends Error {
  readonly status: number | null;
  readonly availabilityFailure: boolean;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = 'ChatClientError';
    this.status = status;
    this.availabilityFailure = isProviderAvailabilityFailure(status);
  }
}

/**
 * A small OpenAI-compatible chat client: one HTTP POST to
 * `${AI_BASE_URL}/chat/completions`, no retries.
 *
 * Returns the assistant's text. A transport failure, timeout, or non-2xx
 * response throws a {@link ChatClientError} with a message safe to show a
 * clinician; upstream bodies are never echoed (see ai/upstreamFailure.ts).
 */
export async function completeChat(options: ChatCompletionOptions): Promise<string> {
  const url = chatCompletionsUrl();
  const key = chatApiKey();
  const model = options.model ?? chatModel();
  const timeoutMs = options.timeoutMs ?? AI_CHAT_TIMEOUT_MS;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: options.messages,
        ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
      }),
    });
  } catch (err) {
    const message =
      err instanceof Error && err.name === 'TimeoutError'
        ? 'The AI endpoint did not answer in time. Check that it is running and reachable.'
        : 'The AI endpoint could not be reached. Check that it is running and reachable.';
    throw new ChatClientError(message);
  }

  if (!response.ok) {
    const failure = await describeFailureSafe(response);
    options.log?.error(failure, 'AI chat error');
    throw new ChatClientError(
      response.status === 429
        ? 'Rate limit exceeded. Please try again shortly.'
        : 'The AI service returned an error. Try again.',
      response.status,
    );
  }

  const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const content = data.choices?.[0]?.message?.content ?? '';
  if (!content.trim()) throw new ChatClientError('The AI service returned no content.');
  return content;
}

/**
 * Bounded upstream failure description for logging. Mirrors the classification
 * in ai/upstreamFailure.ts: only the fixed-vocabulary fields are logged, never
 * the free-text message that could echo clinical input.
 */
async function describeFailureSafe(response: Response): Promise<unknown> {
  let body = '';
  try {
    body = await response.text();
  } catch {
    return { status: response.status };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { status: response.status, contentType: response.headers.get('content-type'), bodyBytes: Buffer.byteLength(body) };
  }
  const error = (parsed as { error?: unknown })?.error;
  const field = (name: 'type' | 'code' | 'param'): string | undefined => {
    if (!error || typeof error !== 'object') return undefined;
    const value = (error as Record<string, unknown>)[name];
    if (typeof value === 'number') return String(value);
    return typeof value === 'string' ? value.slice(0, 100) : undefined;
  };
  return { status: response.status, type: field('type'), code: field('code'), param: field('param') };
}
