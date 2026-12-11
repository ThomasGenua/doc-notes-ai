/** OpenAI-compatible gateways require an explicitly configured chat URL. */
const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';

/** Default chat timeout for note-style calls. */
export const AI_CHAT_TIMEOUT_MS = 45_000;
/** Longer timeout for the contextual clinical assistant (larger context / images). */
export const AI_ASSISTANT_TIMEOUT_MS = 90_000;

export function openAiChatUrl(): string {
  const explicit = process.env.AI_GATEWAY_URL?.trim();
  if (explicit) return explicit;
  return '';
}

export function openAiApiKey(): string {
  return (
    process.env.OPENAI_API_KEY?.trim()
    || process.env.AI_GATEWAY_API_KEY?.trim()
    || ''
  );
}

export function openAiFastModel(): string {
  const explicit = process.env.OPENAI_FAST_MODEL?.trim();
  if (explicit) return explicit;
  return 'gpt-4.1-mini';
}

export function openAiProModel(): string {
  const explicit = process.env.OPENAI_PRO_MODEL?.trim();
  if (explicit) return explicit;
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

export type Provider = 'openai' | 'anthropic';
export type ModelTier = 'fast' | 'pro';

export function providerModel(provider: Provider, tier: ModelTier): string {
  if (provider === 'openai') return tier === 'fast' ? openAiFastModel() : openAiProModel();
  if (tier === 'fast' && process.env.ANTHROPIC_FAST_MODEL?.trim()) return process.env.ANTHROPIC_FAST_MODEL.trim();
  return anthropicModel();
}

export function providerConfiguration(): Record<Provider, boolean> {
  return { openai: Boolean(openAiChatUrl() && openAiApiKey()), anthropic: Boolean(anthropicApiKey()) };
}

/** A preference order. Every configured provider is eligible, at most once. */
export function configuredProviders(): Provider[] {
  const configured = providerConfiguration();
  const preferred = (process.env.AI_PROVIDER_ORDER || '').toLowerCase().split(',').map(s => s.trim());
  const order = new Set([...preferred, 'openai', 'anthropic']);
  return [...order].filter((p): p is Provider => (p === 'openai' || p === 'anthropic') && configured[p]);
}

export function isProviderAvailabilityFailure(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status < 600);
}
