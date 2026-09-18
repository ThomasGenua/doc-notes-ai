/**
 * Server-only AI provider configuration. Endpoints are deliberately explicit:
 * a key by itself must never cause clinical data to start leaving for a new
 * processor that the deployment operator has not assessed.
 */
export function openAiChatUrl(): string {
  return process.env.AI_GATEWAY_URL?.trim() || '';
}

export function openAiApiKey(): string {
  return process.env.OPENAI_API_KEY?.trim() || '';
}

export function openAiFastModel(): string {
  return process.env.OPENAI_FAST_MODEL?.trim() || 'gpt-4.1-mini';
}

export function openAiProModel(): string {
  return process.env.OPENAI_PRO_MODEL?.trim() || 'gpt-4.1';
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
