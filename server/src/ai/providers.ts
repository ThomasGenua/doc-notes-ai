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
 *   transport/provider availability error. Never exposed to the browser.
 *
 * Transcription still expects an OpenAI-compatible /v1/audio/transcriptions
 * endpoint (AI_GATEWAY_URL origin + AI_GATEWAY_API_KEY). DeepSeek chat does
 * not provide that endpoint. Deepgram covers ambient transcription when set.
 */
const DEEPSEEK_CHAT_COMPLETIONS_URL = 'https://api.deepseek.com/v1/chat/completions';
const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';

/** Default chat timeout for note-style calls. */
export const AI_CHAT_TIMEOUT_MS = 45_000;
/** Longer timeout for the contextual clinical assistant (larger context / images). */
export const AI_ASSISTANT_TIMEOUT_MS = 90_000;

function deepseekKey(): string {
  return process.env.DEEPSEEK_API_KEY?.trim() || '';
}

export function openAiChatUrl(): string {
  const explicit = process.env.AI_GATEWAY_URL?.trim();
  if (explicit) return explicit;
  if (deepseekKey()) return DEEPSEEK_CHAT_COMPLETIONS_URL;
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
  // DeepSeek retired deepseek-chat; the current standard id is deepseek-flash.
  if (deepseekKey() && !process.env.AI_GATEWAY_URL?.trim()) return 'deepseek-flash';
  return 'gpt-4.1-mini';
}

export function openAiProModel(): string {
  const explicit = process.env.OPENAI_PRO_MODEL?.trim();
  if (explicit) return explicit;
  if (deepseekKey() && !process.env.AI_GATEWAY_URL?.trim()) return 'deepseek-flash';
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
