/**
 * Decides whether a prescription may be submitted, or which acknowledgment is
 * still outstanding.
 *
 * Extracted from PrescriptionFormView so the rule can be tested. It was a
 * sequence of four `if (...) { toast(); return; }` blocks inside a component
 * with no test coverage — the one piece of logic in the prescribing flow whose
 * failure mode is a drug reaching a patient it should have been held back
 * from. The view still owns the wording and the toasts; only the decision
 * moved.
 */

export interface PrescribingState {
  /** An allergy interaction was detected for this drug/patient pair. */
  allergyWarning: boolean;
  allergyAcknowledged: boolean;
  /** Count of critical-severity dose/safety findings. */
  criticalFindingCount: number;
  safetyAck: boolean;
  /** Count of high-severity gene-drug flags. */
  highPgxFlagCount: number;
  pgxAck: boolean;
  /**
   * The pharmacogenomic lookup did not complete. Distinct from zero flags,
   * which means a screening ran and found nothing — an unavailable check
   * produces zero flags too, and would otherwise pass the flag test above
   * looking exactly like a clean result.
   */
  pgxUnavailable: boolean;
  pgxUnavailableAck: boolean;
}

export type PrescribingBlocker =
  | { kind: 'allergy' }
  | { kind: 'critical_safety'; count: number }
  | { kind: 'high_pgx'; count: number }
  | { kind: 'pgx_unavailable' };

/**
 * Returns the first outstanding acknowledgment, or null when the prescription
 * may proceed.
 *
 * Order is deliberate and matches severity: a known allergy outranks a dose
 * safety finding, which outranks a genotype flag, which outranks the absence
 * of a genotype check. Only one is surfaced at a time so the prescriber reads
 * the most serious thing first rather than a stack of banners.
 *
 * Every blocker here is an acknowledgment rather than a hard stop. That is the
 * proportionate control for a clinician who may have a reason to proceed that
 * the software cannot see; what it must not do is let them proceed without
 * knowing. Refusing outright — particularly for `pgx_unavailable`, which fires
 * when a database is unreachable rather than when anything is wrong with the
 * patient — would create its own harm.
 */
export function prescribingBlocker(state: PrescribingState): PrescribingBlocker | null {
  if (state.allergyWarning && !state.allergyAcknowledged) {
    return { kind: 'allergy' };
  }
  if (state.criticalFindingCount > 0 && !state.safetyAck) {
    return { kind: 'critical_safety', count: state.criticalFindingCount };
  }
  if (state.highPgxFlagCount > 0 && !state.pgxAck) {
    return { kind: 'high_pgx', count: state.highPgxFlagCount };
  }
  if (state.pgxUnavailable && !state.pgxUnavailableAck) {
    return { kind: 'pgx_unavailable' };
  }
  return null;
}
