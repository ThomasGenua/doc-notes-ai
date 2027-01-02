import { config } from '../config.js';
import { canadaRoute } from './canada.js';
import { deepgramApiKey, usesDeepSeek } from './providers.js';

export type TranscribeProvider = 'gateway' | 'deepgram' | 'deepseek' | 'aws-canada';

/** The rule without AI_TRANSCRIBE_PROVIDER: Deepgram, when no gateway serves audio. */
function legacyDeepgram(): boolean {
  return Boolean(deepgramApiKey()) && usesDeepSeek() && !process.env.AI_TRANSCRIBE_URL?.trim();
}

/**
 * Which transcription service this deployment calls; read at call time.
 *
 * The Canadian route decides first: it covers audio as well as text. Then
 * AI_TRANSCRIBE_PROVIDER, independent of the chat gateway. Unset keeps the
 * legacy rule: Deepgram when DEEPGRAM_API_KEY is set, text AI is on DeepSeek
 * and AI_TRANSCRIBE_URL is not configured, else the gateway.
 * (transcribeUpstream keeps the earlier behaviour that a review-model override
 * forces the gateway path when the provider was not set explicitly.)
 */
export function transcribeProvider(): TranscribeProvider {
  if (canadaRoute()) return 'aws-canada';
  return config.AI_TRANSCRIBE_PROVIDER ?? (legacyDeepgram() ? 'deepgram' : 'gateway');
}
