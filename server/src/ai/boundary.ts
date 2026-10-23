import { config } from '../config.js';
import {
  AI_CONSENT_NOTICE_VERSION,
  consentNotice,
  type ConsentKind,
} from './consent-copy.js';

const DEFAULT_GATEWAY = 'https://ai.gateway.lovable.dev/v1/chat/completions';

/**
 * Hosts that are known not to keep inference in Canada.
 *
 * The default gateway is on this list. Setting AI_GATEWAY_RESIDES_IN_CANADA
 * against one of these is ignored rather than believed: a flag that can
 * contradict the URL is how a deployment claims residency it does not have.
 */
const KNOWN_NON_CANADIAN_HOSTS = new Set(['ai.gateway.lovable.dev']);

export function gatewayUrl(): string {
  return process.env.AI_GATEWAY_URL || DEFAULT_GATEWAY;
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
 * The operator's statement is necessary but not sufficient. The default
 * Lovable gateway processes outside Canada (see the PHIPA draft), and
 * claiming otherwise is the contradiction that document exists to catch.
 */
export function gatewayResidesInCanada(): boolean {
  if (!config.AI_GATEWAY_RESIDES_IN_CANADA) return false;
  const host = gatewayHost();
  if (!host || KNOWN_NON_CANADIAN_HOSTS.has(host)) return false;
  return true;
}

/**
 * The cross-border gate for PHI-carrying AI calls.
 *
 * Every /ai and /transcribe request sends chart content — for transcription,
 * the patient's own voice — to the host in AI_GATEWAY_URL. The disclosure
 * audit records each transfer, but recording a flow is not the same as having
 * assessed it: the privacy impact assessment names the gateway's jurisdiction
 * as the one question that must be answered before a clinic is onboarded, and
 * the default gateway is not in Canada.
 *
 * So production fails closed. Until the operator sets
 * AI_DATA_BOUNDARY_ACKNOWLEDGED=true — the deployment-config statement that
 * the assessment in docs/regulatory/phipa-privacy-impact-assessment.md is
 * complete for the configured gateway — the AI features answer 503 with a
 * reason, and the scribe degrades to what it honestly is without them: a
 * recorder with no transcript.
 *
 * Read at call time rather than captured at import, so the boundary tests can
 * exercise the production branch without a separate process.
 */
export function dataBoundaryRefusal(): string | null {
  if (config.NODE_ENV !== 'production') return null;
  if (config.AI_DATA_BOUNDARY_ACKNOWLEDGED) return null;
  return (
    'AI features are disabled: this deployment has not recorded a data-boundary ' +
    'assessment for its AI gateway. Complete docs/regulatory/phipa-privacy-impact-assessment.md ' +
    'for the configured AI_GATEWAY_URL, then set AI_DATA_BOUNDARY_ACKNOWLEDGED=true.'
  );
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
  workbenchDraftsEnabled: boolean;
} {
  const host = gatewayHost();
  const consentKind: ConsentKind = gatewayResidesInCanada() ? 'in-canada' : 'cross-border';
  return {
    gatewayHost: host,
    residesInCanada: consentKind === 'in-canada',
    acknowledged: config.NODE_ENV !== 'production' || config.AI_DATA_BOUNDARY_ACKNOWLEDGED,
    defaultGateway: KNOWN_NON_CANADIAN_HOSTS.has(host),
    consentKind,
    consentNotice: consentNotice(consentKind),
    consentNoticeVersion: AI_CONSENT_NOTICE_VERSION,
    clinicalFunctionsEnabled: config.AI_CLINICAL_FUNCTIONS_ENABLED,
    careDraftsEnabled: config.AI_CARE_DRAFTS_ENABLED,
    workbenchDraftsEnabled: config.AI_WORKBENCH_DRAFTS_ENABLED,
  };
}
