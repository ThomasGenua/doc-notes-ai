import { config } from '../config.js';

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
