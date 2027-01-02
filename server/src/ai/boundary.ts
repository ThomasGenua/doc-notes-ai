import { config } from '../config.js';
import { gatewayUrl, providerHost, usesDeepSeek } from './providers.js';
import { canadaModelRefusal, canadaRoute } from './canada.js';
import { transcribeProvider } from './audio-provider.js';
import {
  AI_CONSENT_NOTICE_VERSION,
  consentNotice,
  type ConsentKind,
} from './consent-copy.js';

export { gatewayUrl };

export function gatewayHost(): string {
  try {
    return new URL(gatewayUrl()).host;
  } catch {
    return '';
  }
}

/**
 * Whether this deployment's inference is in Canada.
 *
 * On the Canadian route the models and region are checked in code and the
 * operator confirms the AWS data terms. For any other gateway the operator must
 * explicitly state that the configured inference endpoints, text and audio,
 * process data in Canada, and a service known to be elsewhere overrides that.
 */
export function gatewayResidesInCanada(): boolean {
  if (canadaRoute()) return !canadaModelRefusal() && config.AI_CANADA_DATA_TERMS_CONFIRMED;
  if (!config.AI_GATEWAY_RESIDES_IN_CANADA) return false;
  const host = gatewayHost();
  if (!host || defaultGateway()) return false;
  // DeepSeek is not a Canadian processor; the operator flag cannot make it one.
  if (isDeepSeekHost() || usesDeepSeek()) return false;
  return !audioLeavesCanada();
}

const FOREIGN_AUDIO = ['lovable.dev', 'deepgram.com', 'deepseek.com', 'openai.com'];

/** The notice covers the recording too, so text in Canada is not enough to say "in Canada". */
function audioLeavesCanada(): boolean {
  const provider = transcribeProvider();
  if (provider === 'deepgram' || provider === 'deepseek') return true;
  const host = providerHost(process.env.AI_TRANSCRIBE_URL?.trim() ?? '').replace(/:\d+$/, '').toLowerCase();
  return FOREIGN_AUDIO.some((name) => host === name || host.endsWith(`.${name}`));
}

function isDeepSeekHost(): boolean {
  try {
    const host = new URL(gatewayUrl()).hostname.toLowerCase();
    return host === 'deepseek.com' || host.endsWith('.deepseek.com');
  } catch {
    return false;
  }
}

/** DeepSeek and Lovable process outside Canada, whatever the operator flag says. */
function defaultGateway(): boolean {
  if (usesDeepSeek()) return true;
  try { const host = new URL(gatewayUrl()).hostname; return host === 'lovable.dev' || host.endsWith('.lovable.dev'); }
  catch { return false; }
}

const DEEPSEEK_REFUSAL =
  'DeepSeek is not approved for patient information. Configure the Canadian AI route or another assessed provider.';

/**
 * Fail closed in production before patient content reaches an inference
 * provider. An operator acknowledgement is not certification or residency
 * verification; consent and clinical-function gates remain separate.
 */
export function dataBoundaryRefusal(): string | null {
  // A wrong model id could route outside Canada, so this one is not relaxed
  // for development.
  const model = canadaRoute() ? canadaModelRefusal() : null;
  if (model) return model;
  if (config.NODE_ENV !== 'production') return null;
  if (!config.AI_DATA_BOUNDARY_ACKNOWLEDGED) return 'AI data-boundary assessment has not been acknowledged for this deployment.';
  if (canadaRoute()) {
    return config.AI_CANADA_DATA_TERMS_CONFIRMED
      ? null
      : 'The Canadian AI route requires the AWS data-use opt-out and retention settings to be confirmed for this deployment.';
  }
  // The acknowledgement cannot cover DeepSeek: it stores data in China and asks
  // not to be sent health data. It stays available for synthetic data outside
  // production.
  if (usesDeepSeek() || isDeepSeekHost()) return DEEPSEEK_REFUSAL;
  try {
    const url = new URL(process.env.AI_GATEWAY_URL?.trim() ?? '');
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw Error('unsafe');
  } catch { return 'AI data-boundary approval requires an explicitly configured HTTPS inference endpoint.'; }
  return null;
}

/**
 * Production gate for ambient transcription.
 *
 * Deepgram receives the consultation audio itself, so the assessment that
 * covers text inference has to cover this host too. Outside production
 * nothing changes; in production the operator must both acknowledge the
 * boundary and name an explicit, credential-free HTTPS endpoint. Error
 * strings say what is missing and never echo the configured URL: its query
 * string or embedded credential may be the secret being protected.
 */
export function deepgramBoundaryRefusal(): string | null {
  if (config.NODE_ENV !== 'production') return null;
  if (!config.AI_DATA_BOUNDARY_ACKNOWLEDGED) {
    return 'AI data-boundary assessment has not been acknowledged for ambient transcription.';
  }
  const raw = process.env.DEEPGRAM_API_URL?.trim() ?? '';
  if (!raw) {
    return 'Ambient transcription requires an explicitly configured DEEPGRAM_API_URL in production.';
  }
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw Error('unsafe');
  } catch {
    return 'Ambient transcription requires a credential-free HTTPS DEEPGRAM_API_URL without query parameters or fragments.';
  }
  return null;
}

/** DeepSeek transcription receives the recording itself, so production refuses it too. */
export function deepseekBoundaryRefusal(): string | null {
  return config.NODE_ENV === 'production' ? DEEPSEEK_REFUSAL : null;
}

/** What the scribe UI needs to name the transfer honestly. */
export function boundaryPublicState(): {
  gatewayHost: string;
  residesInCanada: boolean;
  acknowledged: boolean;
  defaultGateway: boolean;
  consentKind: ConsentKind;
  consentNotice: string;
  consentNoticeVersion: string;
  /**
   * Whether this deployment lets the clinical-decision AI functions run
   * (AI_CLINICAL_FUNCTIONS_ENABLED). The server refuses those with 403 when it
   * is off, so a screen that offers one is offering a button that can only
   * fail; the client hides them instead (useAiClinicalFunctions).
   */
  clinicalFunctionsEnabled: boolean;
  careDraftsEnabled: boolean;
  discrepancyDraftsEnabled:boolean;
  workbenchDraftsEnabled: boolean;
} {
  const host = gatewayHost();
  const consentKind: ConsentKind = gatewayResidesInCanada() ? 'in-canada' : 'cross-border';
  return {
    gatewayHost: host,
    residesInCanada: consentKind === 'in-canada',
    acknowledged: config.AI_DATA_BOUNDARY_ACKNOWLEDGED,
    defaultGateway: defaultGateway(),
    consentKind,
    consentNotice: consentNotice(consentKind),
    consentNoticeVersion: AI_CONSENT_NOTICE_VERSION,
    clinicalFunctionsEnabled: config.AI_CLINICAL_FUNCTIONS_ENABLED,
    careDraftsEnabled: config.AI_CARE_DRAFTS_ENABLED,
    discrepancyDraftsEnabled:config.AI_CARE_DRAFTS_ENABLED&&config.AI_DISCREPANCY_DRAFTS_ENABLED,
    workbenchDraftsEnabled: config.AI_WORKBENCH_DRAFTS_ENABLED,
  };
}
