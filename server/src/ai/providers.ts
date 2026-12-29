/**
 * Server-only AI provider configuration. Endpoints are deliberately explicit:
 * a key by itself must never cause clinical data to start leaving for a new
 * processor that the deployment operator has not assessed.
 *
 * Supported development path for GPTDoc V1 testing:
 *   DEEPSEEK_API_KEY — uses DeepSeek's OpenAI-compatible chat API
 *   (https://api.deepseek.com/v1/chat/completions) without inventing a
 *   separate gateway product. Explicit AI_GATEWAY_URL / OPENAI_* still win
 *   when set, so production gateway deployments are unchanged.
 *
 * AI Assistant fallback:
 *   ANTHROPIC_API_KEY — used only when DeepSeek/primary chat fails with a
 *   transport/provider availability error, and only by
 *   chatCompletionWithFailover() below. Never exposed to the browser.
 *
 * Chat and transcription are configured independently. Transcription uses
 * AI_TRANSCRIBE_URL + AI_TRANSCRIBE_API_KEY when set (any OpenAI-compatible
 * /v1/audio/transcriptions server, e.g. a self-hosted Whisper), otherwise the
 * AI_GATEWAY_URL origin + AI_GATEWAY_API_KEY as before. DeepSeek chat does not
 * serve /v1/audio/transcriptions: DeepSeek speech-to-text is a separate
 * endpoint (POST /v1/tools/asr), selected with AI_TRANSCRIBE_PROVIDER=deepseek
 * and addressed through DEEPSEEK_ASR_URL. Deepgram covers ambient transcription
 * when set, or when AI_TRANSCRIBE_PROVIDER=deepgram says so explicitly.
 */
const DEEPSEEK_CHAT_COMPLETIONS_URL = 'https://api.deepseek.com/v1/chat/completions';
const DEEPSEEK_ASR_DEFAULT_URL = 'https://api.deepseek.com/v1/tools/asr';
/** DeepSeek's OpenAI-compatible chat model id (AGENTS.md 'Model providers'). */
export const DEEPSEEK_FLASH_MODEL = 'deepseek-flash';
const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';

/** Default chat timeout for note-style calls. */
export const AI_CHAT_TIMEOUT_MS = 45_000;
/** Longer timeout for the contextual clinical assistant (larger context / images). */
export const AI_ASSISTANT_TIMEOUT_MS = 90_000;

function deepseekKey(): string {
  return process.env.DEEPSEEK_API_KEY?.trim() || '';
}

/** The DeepSeek API key, for callers outside this module (chat gateway key, ASR). */
export function deepseekApiKey(): string {
  return deepseekKey();
}

/** DeepSeek chat URL; DEEPSEEK_API_URL overrides the public endpoint (tests, proxies). */
export function deepseekApiUrl(): string {
  return process.env.DEEPSEEK_API_URL?.trim() || DEEPSEEK_CHAT_COMPLETIONS_URL;
}

/** DeepSeek speech-to-text endpoint; DEEPSEEK_ASR_URL overrides it (tests, proxies). */
export function deepseekAsrUrl(): string {
  return process.env.DEEPSEEK_ASR_URL?.trim() || DEEPSEEK_ASR_DEFAULT_URL;
}

/** True when no explicit gateway URL is set and DeepSeek is the chat provider. */
export function deepseekDirectPathActive(): boolean {
  return Boolean(deepseekKey()) && !process.env.AI_GATEWAY_URL?.trim();
}

export function openAiChatUrl(): string {
  const explicit = process.env.AI_GATEWAY_URL?.trim();
  if (explicit) return explicit;
  if (deepseekKey()) return deepseekApiUrl();
  return '';
}

export function openAiApiKey(): string {
  return (
    process.env.OPENAI_API_KEY?.trim()
    || deepseekKey()
    || process.env.AI_GATEWAY_API_KEY?.trim()
    || ''
  );
}

export function openAiFastModel(): string {
  const explicit = process.env.OPENAI_FAST_MODEL?.trim();
  if (explicit) return explicit;
  // The DeepSeek id retired in 2026 is deliberately not named here: the
  // provider-scan test asserts that dead id appears nowhere in server/src.
  if (deepseekDirectPathActive()) return DEEPSEEK_FLASH_MODEL;
  return 'gpt-4.1-mini';
}

export function openAiProModel(): string {
  const explicit = process.env.OPENAI_PRO_MODEL?.trim();
  if (explicit) return explicit;
  if (deepseekDirectPathActive()) return DEEPSEEK_FLASH_MODEL;
  return 'gpt-4.1';
}

export function deepgramApiUrl(): string {
  return process.env.DEEPGRAM_API_URL?.trim() || '';
}

export function deepgramApiKey(): string {
  return process.env.DEEPGRAM_API_KEY?.trim() || '';
}

export function anthropicApiKey(): string {
  return process.env.ANTHROPIC_API_KEY?.trim() || '';
}

export function anthropicMessagesUrl(): string {
  return process.env.ANTHROPIC_API_URL?.trim() || ANTHROPIC_MESSAGES_URL;
}

export function anthropicModel(): string {
  return process.env.ANTHROPIC_MODEL?.trim() || 'claude-sonnet-5-5';
}

export function providerHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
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

/**
 * Raised when the deployment has no usable primary chat provider.
 *
 * It is typed, not a string match, so a route can answer 503 ("this is not
 * configured here") rather than 502 ("the provider failed") without guessing
 * from the message.
 */
export class AiProviderNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiProviderNotConfiguredError';
  }
}

export type ChatCompletionProvider = 'deepseek' | 'anthropic' | 'gateway';

export interface ChatCompletionRequest {
  /** Instructions the model must follow. Sent verbatim. */
  system: string;
  /** The untrusted material to work on. Sent verbatim. */
  user: string;
  maxTokens: number;
  /** Per-attempt timeout; defaults to AI_CHAT_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Tests only: replaces globalThis.fetch so no request leaves the process. */
  fetchImpl?: typeof fetch;
  /**
   * Optional sink. Receives the provider id and HTTP status only — never the
   * prompt, the completion, or anything derived from either.
   */
  log?: { warn: (obj: unknown, msg?: string) => void };
}

export interface ChatCompletionResult {
  content: string;
  provider: ChatCompletionProvider;
  model: string;
  failover: boolean;
}

/** Shared wire format for direct OpenAI-compatible chat transports. */
export function postCompatibleChat(url: string, key: string, body: object, signal: AbortSignal,
  doFetch: typeof fetch, transport: RequestInit = {}): Promise<Response> {
  return doFetch(url, { ...transport, method:'POST', redirect:'error', signal,
    headers:{'Content-Type':'application/json', ...(key && {Authorization:'Bearer ' + key})}, body:JSON.stringify(body) });
}

/**
 * One chat call, with the one failover this deployment actually has.
 *
 * The primary is the OpenAI-compatible endpoint behind openAiChatUrl() — in a
 * deployment with no AI_GATEWAY_URL that is DeepSeek, and that is the only
 * case this helper serves: a gateway deployment posts to gatewayUrl() itself
 * and never reaches here. Anthropic is tried once, and only for a
 * transport/provider-availability failure. A 400/401/403/404/413/422 is a
 * content, auth or contract problem, so failing over would hide it and pay a
 * second provider to do so.
 *
 * Nothing is added to either body: the supplied system/user strings are the
 * whole conversation. Logging is limited to provider and status.
 */
export async function chatCompletionWithFailover(
  request: ChatCompletionRequest,
): Promise<ChatCompletionResult> {
  const doFetch = request.fetchImpl ?? globalThis.fetch;
  const timeoutMs = request.timeoutMs ?? AI_CHAT_TIMEOUT_MS;

  if (process.env.AI_GATEWAY_URL?.trim()) {
    // Callers branch on AI_GATEWAY_URL before choosing this helper. Reaching
    // here means that branch is wrong, and silently using DeepSeek would send
    // patient content somewhere the gateway deployment did not assess.
    throw new AiProviderNotConfiguredError(
      'AI_GATEWAY_URL is set; the chat failover helper is only used by direct-provider deployments.',
    );
  }

  const primaryUrl = openAiChatUrl();
  const primaryKey = openAiApiKey();
  if (!primaryUrl || !primaryKey) {
    throw new AiProviderNotConfiguredError(
      'No primary chat provider is configured. Set DEEPSEEK_API_KEY, or configure AI_GATEWAY_URL with AI_GATEWAY_API_KEY.',
    );
  }

  const primaryModel = openAiFastModel();
  let primary: Response | null = null;
  let primaryError: unknown;
  try {
    primary = await postCompatibleChat(primaryUrl, primaryKey, {
      model:primaryModel, max_tokens:request.maxTokens,
      messages:[{role:'system',content:request.system},{role:'user',content:request.user}],
    }, AbortSignal.timeout(timeoutMs), doFetch);
  } catch (err) {
    primaryError = err;
  }

  if (!primary) {
    if (!isProviderAvailabilityFailure(null, primaryError)) {
      request.log?.warn({ provider: 'deepseek', status: null }, 'chat provider request failed; not failing over');
      throw primaryError instanceof Error ? primaryError : new Error('Chat provider request failed.');
    }
    request.log?.warn({ provider: 'deepseek', status: null }, 'chat provider unavailable; failing over');
  } else if (primary.ok) {
    return {
      content: await openAiChatContent(primary),
      provider: 'deepseek',
      model: primaryModel,
      failover: false,
    };
  } else if (!isProviderAvailabilityFailure(primary.status)) {
    // Content, auth or contract failure: surface it rather than masking it
    // behind a second provider (and a second bill).
    request.log?.warn({ provider: 'deepseek', status: primary.status }, 'chat provider refused the request; not failing over');
    throw new Error(`Chat provider responded ${primary.status}.`);
  } else {
    request.log?.warn({ provider: 'deepseek', status: primary.status }, 'chat provider unavailable; failing over');
  }

  const failoverKey = anthropicApiKey();
  if (!failoverKey) {
    throw new Error('The primary chat provider failed and ANTHROPIC_API_KEY is not configured for failover.');
  }
  const failoverModel = anthropicModel();
  let secondary: Response;
  try {
    secondary = await doFetch(anthropicMessagesUrl(), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'x-api-key': failoverKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: failoverModel,
        max_tokens: request.maxTokens,
        system: request.system,
        messages: [{ role: 'user', content: request.user }],
      }),
    });
  } catch (err) {
    request.log?.warn({ provider: 'anthropic', status: null }, 'chat failover transport failure');
    throw err instanceof Error ? err : new Error('Chat failover request failed.');
  }
  if (!secondary.ok) {
    request.log?.warn({ provider: 'anthropic', status: secondary.status }, 'chat failover failed');
    throw new Error(`Chat failover provider responded ${secondary.status}.`);
  }
  return {
    content: await anthropicChatContent(secondary),
    provider: 'anthropic',
    model: failoverModel,
    failover: true,
  };
}

async function openAiChatContent(response: Response): Promise<string> {
  const wire = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
  const content = wire.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('Chat provider returned no content.');
  return content;
}

async function anthropicChatContent(response: Response): Promise<string> {
  const wire = (await response.json()) as { content?: Array<{ text?: unknown }> };
  const text = wire.content?.[0]?.text;
  if (typeof text !== 'string') throw new Error('Chat failover provider returned no content.');
  return text;
}
