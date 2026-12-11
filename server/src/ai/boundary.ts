import { providerConfiguration } from './providers.js';
import { config } from '../config.js';
import {
  AI_CONSENT_NOTICE_VERSION,
  WRITTEN_NOTE_NOTICE_VERSION,
  consentNotice,
  type ConsentKind,
  type ConsentPurpose,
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
  if (providerConfiguration().anthropic || !config.AI_GATEWAY_RESIDES_IN_CANADA) return false;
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
export function boundaryPublicState(purpose: ConsentPurpose = 'recording'): {
  providers: ReturnType<typeof providerConfiguration>;
  gatewayHost: string;
  residesInCanada: boolean;
  acknowledged: boolean;
  defaultGateway: boolean;
  consentKind: ConsentKind;
  consentNotice: string;
  consentNoticeVersion: string;
} {
  const host = gatewayHost();
  const consentKind: ConsentKind = gatewayResidesInCanada() ? 'in-canada' : 'cross-border';
  return {
    providers: providerConfiguration(),
    gatewayHost: host,
    residesInCanada: consentKind === 'in-canada',
    // Always true: the deployment acknowledgment gate is no longer enforced.
    acknowledged: true,
    defaultGateway: false,
    consentKind,
    consentNotice: consentNotice(consentKind, purpose),
    consentNoticeVersion: purpose === 'written-note' ? WRITTEN_NOTE_NOTICE_VERSION : AI_CONSENT_NOTICE_VERSION,
  };
}
