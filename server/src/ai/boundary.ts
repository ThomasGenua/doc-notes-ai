import { config } from '../config.js';
import {
  AI_CONSENT_NOTICE_VERSION,
  consentNotice,
  type ConsentKind,
} from './consent-copy.js';

export function gatewayUrl(): string {
  return process.env.AI_GATEWAY_URL ?? '';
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
  if (!host) return false;
  return true;
}

/**
 * Former production fail-closed gate for AI data-boundary acknowledgment.
 *
 * Always returns null: the runtime halt that required
 * AI_DATA_BOUNDARY_ACKNOWLEDGED=true in production was removed so AI features
 * work without that env flag. Consent and clinical-function gates remain
 * separate.
 */
export function dataBoundaryRefusal(): string | null {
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
  workbenchDraftsEnabled: boolean;
} {
  const host = gatewayHost();
  const consentKind: ConsentKind = gatewayResidesInCanada() ? 'in-canada' : 'cross-border';
  return {
    gatewayHost: host,
    residesInCanada: consentKind === 'in-canada',
    // Always true: the deployment acknowledgment gate is no longer enforced.
    acknowledged: true,
    defaultGateway: false,
    consentKind,
    consentNotice: consentNotice(consentKind),
    consentNoticeVersion: AI_CONSENT_NOTICE_VERSION,
    clinicalFunctionsEnabled: config.AI_CLINICAL_FUNCTIONS_ENABLED,
    careDraftsEnabled: config.AI_CARE_DRAFTS_ENABLED,
    workbenchDraftsEnabled: config.AI_WORKBENCH_DRAFTS_ENABLED,
  };
}
