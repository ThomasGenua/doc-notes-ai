import { config } from '../config.js';
import { chatCompletionsUrl } from './providers.js';
import {
  AI_CONSENT_NOTICE_VERSION,
  consentNotice,
  type ConsentKind,
} from './consent-copy.js';

/**
 * The chat-completions URL. Resolved once through the canonical provider
 * config (AI_BASE_URL, default local LM Studio) so every chat consumer and
 * the consent/residency checks agree on where clinical text is going.
 */
export function gatewayUrl(): string {
  return chatCompletionsUrl();
}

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

function defaultGateway(): boolean {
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
    // The resolved URL (AI_BASE_URL or the local default), not the raw legacy
    // variable: production must still refuse the local HTTP default.
    const url = new URL(gatewayUrl());
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw Error('unsafe');
  } catch { return 'AI data-boundary approval requires an explicitly configured HTTPS inference endpoint.'; }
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
