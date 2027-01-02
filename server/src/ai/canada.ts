/**
 * The Canadian AI route: AI_CANADA_ROUTE=aws sends both text and audio to AWS
 * in Canada, for every practice that is not a US one.
 *
 * One switch covers both, so a deployment cannot draft notes in Canada while
 * its recordings go somewhere else. While it is on, AI_GATEWAY_URL,
 * DEEPSEEK_*, DEEPGRAM_* and AI_TRANSCRIBE_* are not consulted at all, and
 * nothing fails over to another provider.
 *
 * The region is fixed here, not read from AWS_REGION. Text uses Bedrock's
 * `ca.` inference profiles, which AWS documents as routing only between
 * ca-central-1 and ca-west-1. The same model under a `us.` or `global.` profile
 * can be served outside Canada even when called from Montréal, so any other id
 * is refused rather than sent.
 *
 * No imports: providers.ts depends on this file.
 */
export const CANADA_REGION = 'ca-central-1';
export const CANADA_CHAT_URL = `https://bedrock-runtime.${CANADA_REGION}.amazonaws.com/`;
export const CANADA_AUDIO_HOST = `transcribestreaming.${CANADA_REGION}.amazonaws.com`;
/** What the disclosure record and the listening index call the audio service. */
export const CANADA_AUDIO_MODEL = 'aws-transcribe';
const DEFAULT_MODEL = 'ca.anthropic.claude-sonnet-5-5';
const CANADA_MODEL = /^ca\.anthropic\.claude-[a-z0-9][a-z0-9.:-]*$/;

export function canadaRoute(): boolean {
  return process.env.AI_CANADA_ROUTE?.trim() === 'aws';
}

export function canadaFlashModel(): string {
  return process.env.AI_CANADA_MODEL_FLASH?.trim() || DEFAULT_MODEL;
}

export function canadaProModel(): string {
  return process.env.AI_CANADA_MODEL_PRO?.trim() || DEFAULT_MODEL;
}

export function isCanadaModel(model: string): boolean {
  return CANADA_MODEL.test(model);
}

/** Why the configured models may not be used, in any environment; null when they may. */
export function canadaModelRefusal(): string | null {
  return isCanadaModel(canadaFlashModel()) && isCanadaModel(canadaProModel())
    ? null
    : 'The Canadian AI route accepts only Canada inference profiles (model ids starting with "ca.anthropic.claude-").';
}
