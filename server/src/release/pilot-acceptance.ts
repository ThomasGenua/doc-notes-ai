/**
 * Shared numeric gates for the clinic pilot. The events that feed them already exist
 * (`pilot_metric_events`); what was missing was a published bar, so a report
 * of "median 11 minutes" could not be accepted or refused.
 *
 * These numbers are design-partner acceptance, not a clinical claim. They are
 * the bar for recruiting the next clinician, not for advertising an outcome.
 */

export const PILOT_ACCEPTANCE = {
  /** Median recording_started → note_attached, minutes. */
  documentationTimeMedianMinutes: 10,
  /** p90 of the same interval. */
  documentationTimeP90Minutes: 20,
  /**
   * Explicit rejections / notes drafted. Silent edits show up in AI
   * acceptance, not here; this is only the "send it back" rate.
   */
  criticalCorrectionRateMax: 0.1,
  /** Mean share of the AI draft surviving into the approved note. */
  aiAcceptanceMeanMin: 0.7,
  /**
   * Approved notes that reach export_confirmed within one clinic-local day.
   * The certified EMR is still the system of record; this is whether the
   * handoff happened, not whether the EMR accepted the document.
   */
  exportConfirmedRateMin: 0.95,
  /** recording/transcription failures / recordings started. */
  sessionFailureRateMax: 0.05,
  /** Share of last week's active clinicians who are active again this week. */
  clinicianRetentionMin: 0.8,
  /** Design partners to recruit after the ten synthetic encounters pass. */
  designPartnerCount: { min: 3, max: 5 },
  syntheticEncounterCount: 10,
} as const;

export type PilotAcceptance = typeof PILOT_ACCEPTANCE;
