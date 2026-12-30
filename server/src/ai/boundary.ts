import { config } from '../config.js';
import { gatewayUrl, usesDeepSeek } from './providers.js';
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
 * The operator must explicitly state that the configured inference endpoint
 * processes data in Canada.
 */
export function gatewayResidesInCanada(): boolean {
  if (!config.AI_GATEWAY_RESIDES_IN_CANADA) return false;
  const host = gatewayHost();
  if (!host || defaultGateway()) return false;
  return true;
}

/** DeepSeek and Lovable process outside Canada, whatever the operator flag says. */
function defaultGateway(): boolean {
  if (usesDeepSeek()) return true;
  try { const host = new URL(gatewayUrl()).hostname; return host === 'lovable.dev' || host.endsWith('.lovable.dev'); }
  catch { return false; }
}

/**
 * Fail closed in production before patient content reaches an inference
 * provider. An operator acknowledgement is not certification or residency
 * verification; consent and clinical-function gates remain separate.
 */
export function dataBoundaryRefusal(): string | null {
  if (config.NODE_ENV !== 'production') return null;
  if (!config.AI_DATA_BOUNDARY_ACKNOWLEDGED) return 'AI data-boundary assessment has not been acknowledged for this deployment.';
  try {
    const url = new URL(process.env.AI_GATEWAY_URL ?? '');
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
