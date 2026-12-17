/**
 * Signed notes that have not been billed to OHIP yet, and what a claim for one
 * can be pre-filled with.
 *
 * Only what the chart actually holds is pre-filled: the patient, their date of
 * birth, an Ontario health card on file (split into number and version code)
 * and the visit date. Fee code, diagnostic code and referring provider are
 * left for the doctor — guessing a billing code is how a claim gets rejected
 * or, worse, paid for a service that was not provided.
 */

/** Search range only. Filing windows depend on the applicable program and service date. */
const REVIEW_LOOKBACK_DAYS = 183;

export interface SignedNoteRow {
  id: string;
  patient_id: string | null;
  appointment_id: string | null;
  signed_at: string | null;
  created_at: string;
}

export interface ClaimPatient {
  id: string;
  date_of_birth: string | null;
  health_card_number: string | null;
  health_card_province: string | null;
}

export interface ClaimPrefill {
  noteId: string;
  patientId: string;
  healthNumber: string;
  versionCode: string;
  patientDob: string;
  serviceDate: string;
}

const DAY_MS = 86_400_000;

/** The calendar date in Ontario, where the claim is billed. */
export function ontarioDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Toronto' });
}

/** Earliest signed-at instant still inside the review window from `now`. */
export function unbilledCutoff(now: Date): string {
  return new Date(now.getTime() - REVIEW_LOOKBACK_DAYS * DAY_MS).toISOString();
}

/** Signed notes with a patient and no OHIP claim linked to them, oldest first. */
export function unbilledSignedNotes(notes: readonly SignedNoteRow[], claims: readonly { note_id: string | null }[]): SignedNoteRow[] {
  const billed = new Set(claims.map((c) => c.note_id).filter(Boolean));
  return notes
    .filter((n) => n.signed_at && n.patient_id && !billed.has(n.id))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/** An Ontario card on file is stored as 10 digits plus an optional 2-letter version code. */
export function splitOntarioCard(card: string | null, province: string | null): { healthNumber: string; versionCode: string } {
  const m = province === 'ON' && card ? /^(\d{10})([A-Z]{0,2})$/.exec(card.toUpperCase().replace(/[\s-]/g, '')) : null;
  return m ? { healthNumber: m[1], versionCode: m[2] } : { healthNumber: '', versionCode: '' };
}

/** The visit's date when the note is linked to one, else the day the note was started. */
export function serviceDateFor(note: SignedNoteRow, appointmentAt?: string | null): string {
  return ontarioDate(appointmentAt || note.created_at);
}

export function claimPrefill(note: SignedNoteRow, patient: ClaimPatient, appointmentAt?: string | null): ClaimPrefill {
  return {
    noteId: note.id,
    patientId: patient.id,
    ...splitOntarioCard(patient.health_card_number, patient.health_card_province),
    patientDob: patient.date_of_birth ?? '',
    serviceDate: serviceDateFor(note, appointmentAt),
  };
}
