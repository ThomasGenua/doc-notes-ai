import { canadaFlashModel, canadaProModel, canadaRoute } from './canada.js';
import { DEEPSEEK_MODEL, usesDeepSeek } from './providers.js';

/**
 * Chat model ids sent to the configured AI provider.
 *
 * On the Canadian route they come from canada.ts (AI_CANADA_MODEL_FLASH / _PRO).
 * On DeepSeek both tiers are deepseek-flash and the overrides are ignored: an
 * id left over from another gateway would only fail there. The other defaults
 * are the hosted gateway's ids. A deployment that points
 * AI_GATEWAY_URL at an OpenAI-compatible server (for example LM Studio or
 * vLLM) names the model that server serves with AI_MODEL_FLASH (every
 * standard call) and AI_MODEL_PRO (the few long-form calls). If only
 * AI_MODEL_FLASH is set, AI_MODEL_PRO falls back to it, so one local model
 * can serve everything. Read at call time so tests and operators can change
 * them without re-importing modules.
 */

const DEFAULT_FLASH = 'google/gemini-2.5-flash';
const DEFAULT_PRO = 'google/gemini-2.5-pro';

export function flashModel(): string {
  if (canadaRoute()) return canadaFlashModel();
  if (usesDeepSeek()) return DEEPSEEK_MODEL;
  return process.env.AI_MODEL_FLASH?.trim() || DEFAULT_FLASH;
}

export function proModel(): string {
  if (canadaRoute()) return canadaProModel();
  if (usesDeepSeek()) return DEEPSEEK_MODEL;
  return process.env.AI_MODEL_PRO?.trim() || process.env.AI_MODEL_FLASH?.trim() || DEFAULT_PRO;
}
