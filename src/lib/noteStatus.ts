import type { NoteStatus } from '@/types/medical';

/**
 * Translating note review state between the UI and the database.
 *
 * The two disagree on vocabulary. `patient_notes` validates against
 * draft/transcript_pending/soap_pending/approved/rejected via a trigger, while
 * the app models the same thing as draft/pending_review/approved/rejected.
 * Saving a note a clinician had marked pending therefore raised
 * `invalid note status: pending_review` from Postgres and lost the save.
 *
 * The mapping is written as an exhaustive record rather than a conditional so
 * that adding a `NoteStatus` member is a compile error here. The original bug
 * was precisely a status that reached the database unmapped, and a `??`
 * fallthrough would let the next one do the same — silently, and only at
 * runtime, on a clinician's save.
 */
const TO_DB: Record<NoteStatus, string> = {
  draft: 'draft',
  // The database's name for a note whose generated SOAP text awaits review,
  // which is what 'pending_review' means in the UI.
  pending_review: 'soap_pending',
  approved: 'approved',
  rejected: 'rejected',
};

/**
 * Both database pending states collapse to the single one the UI has.
 *
 * Nothing currently writes 'transcript_pending' — it exists in the trigger's
 * allowed set and nowhere else — so the collapse is presently unobservable. If
 * a transcription queue ever starts writing it, a note round-tripped through
 * the editor would come back as 'soap_pending', and the UI would need its own
 * concept before that becomes correct.
 */
/**
 * A Map rather than an object literal. The key here is an arbitrary string
 * read back from the database, and an object lookup answers 'constructor' or
 * 'toString' with an inherited function — truthy, so it would sail past the
 * fallback and be returned as a status.
 */
const FROM_DB = new Map<string, NoteStatus>([
  ['draft', 'draft'],
  ['transcript_pending', 'pending_review'],
  ['soap_pending', 'pending_review'],
  ['approved', 'approved'],
  ['rejected', 'rejected'],
]);

/**
 * Notes predating the status column were backfilled to 'approved', so an
 * unrecognised or absent value means "already part of the record" rather than
 * "needs review". Defaulting to a pending state instead would drop historical
 * notes into a review queue nobody asked for.
 */
export const DEFAULT_STATUS: NoteStatus = 'approved';

export function toDbStatus(status: NoteStatus | undefined): string {
  return status ? TO_DB[status] : DEFAULT_STATUS;
}

export function fromDbStatus(status: string | null | undefined): NoteStatus {
  return (status ? FROM_DB.get(status) : undefined) ?? DEFAULT_STATUS;
}
