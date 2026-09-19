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
 * Transcription still expects an OpenAI-compatible /v1/audio/transcriptions
 * endpoint (AI_GATEWAY_URL origin + AI_GATEWAY_API_KEY). DeepSeek chat does
 * not provide that endpoint.
 */
const DEEPSEEK_CHAT_COMPLETIONS_URL = 'https://api.deepseek.com/v1/chat/completions';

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
  // DeepSeek-only path (no custom gateway URL): use DeepSeek chat model IDs.
  if (deepseekKey() && !process.env.AI_GATEWAY_URL?.trim()) return 'deepseek-chat';
  return 'gpt-4.1-mini';
}

export function openAiProModel(): string {
  const explicit = process.env.OPENAI_PRO_MODEL?.trim();
  if (explicit) return explicit;
  if (deepseekKey() && !process.env.AI_GATEWAY_URL?.trim()) return 'deepseek-chat';
  return 'gpt-4.1';
}

export function deepgramApiUrl(): string {
  return process.env.DEEPGRAM_API_URL?.trim() || '';
}

export function deepgramApiKey(): string {
  return process.env.DEEPGRAM_API_KEY?.trim() || '';
}

export function providerHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}
