/**
 * Chat model ids sent to the configured AI gateway.
 *
 * Defaults are the hosted gateway's ids. A deployment that points
 * AI_GATEWAY_URL at an OpenAI-compatible server (for example LM Studio or
 * vLLM) names the model that server serves with AI_MODEL_FLASH (every
 * standard call) and AI_MODEL_PRO (the few long-form calls). If only
 * AI_MODEL_FLASH is set, AI_MODEL_PRO falls back to it, so one local model
 * can serve everything. Read at call time so tests and operators can change
 * them without re-importing modules. With no AI_GATEWAY_URL and DEEPSEEK_API_KEY
 * set, the DeepSeek direct path is the chat provider (providers.ts), whose
 * model id is deepseek-flash rather than a hosted-gateway Gemini id.
 */
import { DEEPSEEK_FLASH_MODEL, deepseekDirectPathActive } from './providers.js';

const DEFAULT_FLASH = 'google/gemini-2.5-flash';
const DEFAULT_PRO = 'google/gemini-2.5-pro';

export function flashModel(): string {
  return process.env.AI_MODEL_FLASH?.trim()
    || (deepseekDirectPathActive() ? DEEPSEEK_FLASH_MODEL : DEFAULT_FLASH);
}

export function proModel(): string {
  return process.env.AI_MODEL_PRO?.trim()
    || process.env.AI_MODEL_FLASH?.trim()
    || (deepseekDirectPathActive() ? DEEPSEEK_FLASH_MODEL : DEFAULT_PRO);
}
