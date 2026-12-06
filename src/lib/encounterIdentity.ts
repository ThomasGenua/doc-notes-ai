/**
 * One encounter, one patient — stated once so everything else can agree.
 *
 * The scribe binds a session to a patient before the microphone opens, and
 * notes require a chart. What was still missing is the part that survives
 * those two being changed: consent given for one patient staying ticked when
 * the picker moves to another, and nothing anywhere checking that the
 * appointment a note is filed against belongs to the patient the note is
 * about.
 *
 * Both are identity questions rather than validation questions, so they are
 * answered from data here and enforced in the database, rather than being
 * spread across the handlers that happen to touch them.
 */

/**
 * Consent, and who it was given for.
 *
 * A boolean cannot express this. Consent is obtained from a person, for a
 * recording of that person, and it is recorded against their chart — so
 * "consented: true" carried across a change of patient is not a stale flag,
 * it is consent attributed to someone who never gave it.
 */
export interface EncounterConsent {
  patientId: string;
  recordingVisitId?: string;
  kind: string;
}

/**
 * Whether consent covers the patient the encounter is now for.
 *
 * Derived rather than reset by an event. An event handler has to be attached
 * to every path that can change the patient — the picker, releasing a bound
 * encounter, a chart being archived underneath the session — and the one that
 * gets forgotten fails silently, in the direction of proceeding.
 */
export function consentCovers(
  consent: EncounterConsent | null,
  patientId: string | null,
): boolean {
  if (!consent || !patientId) return false;
  return consent.patientId === patientId;
}

export interface IdentityClaim {
  /** The patient the encounter is bound to. */
  encounterPatientId: string | null;
  /** The patient on the appointment being documented, when there is one. */
  appointmentPatientId?: string | null;
  /** The patient a recovered recording belongs to, when one is being used. */
  recordingPatientId?: string | null;
}

export type IdentityViolation =
  | 'no-patient'
  | 'appointment-belongs-to-another-patient'
  | 'recording-belongs-to-another-patient';

/**
 * What is wrong with this encounter's identity, if anything.
 *
 * An absent id is not a violation of agreement — it is simply not linked, and
 * a note with no appointment is ordinary. Disagreement is the violation.
 */
export function identityViolation(claim: IdentityClaim): IdentityViolation | null {
  if (!claim.encounterPatientId) return 'no-patient';
  if (
    claim.appointmentPatientId != null &&
    claim.appointmentPatientId !== claim.encounterPatientId
  ) {
    return 'appointment-belongs-to-another-patient';
  }
  if (
    claim.recordingPatientId != null &&
    claim.recordingPatientId !== claim.encounterPatientId
  ) {
    return 'recording-belongs-to-another-patient';
  }
  return null;
}

/**
 * What to put in front of a clinician when the invariant breaks.
 *
 * Written as a refusal with a reason rather than a failure. "Could not save"
 * invites a retry; this cannot be retried into working, and the clinician
 * needs to know which two things disagree so they can tell which one is wrong.
 */
export function describeIdentityViolation(violation: IdentityViolation): string {
  switch (violation) {
    case 'no-patient':
      return 'This encounter has no patient. Choose one before recording or saving.';
    case 'appointment-belongs-to-another-patient':
      return 'This visit belongs to a different patient than the note. Nothing has been saved. Start the encounter from that patient’s visit instead.';
    case 'recording-belongs-to-another-patient':
      return 'That recording was made for a different patient. Nothing has been saved. Open their encounter to use it.';
  }
}

/**
 * True when the database refused a write on identity grounds.
 *
 * Takes the thrown value rather than a string, because of what actually gets
 * thrown. `supabase.from(...).insert(...)` resolves to `{ data, error }` and
 * the call sites do `if (error) throw error` — and `error` is an `ApiError`,
 * a PLAIN object of `{ message, status }` (src/lib/api/client.ts), not an
 * `Error`. Guarding the call site with `e instanceof Error ? e.message : null`
 * therefore produced `null` for every real refusal, so the one message this
 * function exists to recognise was the one it never saw. Unit tests passed:
 * they handed it a string.
 */
export function isIdentityRefusal(thrown: unknown): boolean {
  const message = refusalMessage(thrown);
  if (!message) return false;
  return message.includes('encounter_identity');
}

/**
 * The message out of whatever was thrown.
 *
 * Three shapes reach here — a bare string, an `Error`, and the API client's
 * plain `{ message }` — and only the last one is what a refused write is,
 * which is why it is the one that has to work.
 */
function refusalMessage(thrown: unknown): string | null {
  if (typeof thrown === 'string') return thrown;
  if (thrown instanceof Error) return thrown.message;
  if (thrown && typeof thrown === 'object' && 'message' in thrown) {
    const message = (thrown as { message: unknown }).message;
    return typeof message === 'string' ? message : null;
  }
  return null;
}
