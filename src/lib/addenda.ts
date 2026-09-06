import type { ClinicalNotePdfFormat } from '@/utils/pdfGenerator';

/**
 * Corrections written after a note was signed, and whether the filed copy has
 * caught up with them.
 *
 * Signing is irreversible and a database trigger enforces it, so every
 * correction after signature is an addendum. That much already worked: the
 * table exists, the RPC writes one, and the screen lists them.
 *
 * What did not work is everything downstream. The exported document — the one
 * that goes into the clinic's certified EMR, which is the system of record
 * during the pilot — was built from the note body alone and carried no addenda
 * at all. So a clinician could correct a dose, see the correction on screen,
 * export the note, and file a document that still had the wrong dose in it,
 * with nothing anywhere saying the two had diverged.
 *
 * The ledger made it worse rather than catching it. A confirmed handoff hid its
 * own controls, so after correcting a filed note there was no way to record
 * having re-filed it, and the screen went on reading "Filed in clinic EMR".
 *
 * This module holds the two questions that fixes: what the filed copy is
 * missing, and which documents carry addenda at all.
 */

export interface NoteAddendum {
  id: string;
  body: string;
  /** Why the correction was made. The schema requires at least three characters. */
  reason: string;
  createdAt: Date;
}

export type FiledCopyState =
  /** Never confirmed in the EMR. The handoff card's ordinary starting state. */
  | { status: 'never-filed' }
  /** Confirmed, and nothing has been written since. */
  | { status: 'current'; confirmedAt: Date }
  /**
   * Confirmed, and then amended. The EMR holds a document that predates
   * `since`, and no part of the product had previously noticed.
   */
  | { status: 'amended'; confirmedAt: Date; since: NoteAddendum[] };

/**
 * Whether the copy in the EMR still matches the chart.
 *
 * An addendum written at exactly the confirmation instant counts as amended.
 * The two directions are not symmetrical: reporting a stale copy as current
 * leaves a wrong document in the system of record and tells the clinician
 * everything is done, while reporting a current copy as amended costs one
 * unnecessary re-file. Ties go the safe way.
 */
export function filedCopyState(
  confirmedAt: Date | null | undefined,
  addenda: readonly NoteAddendum[],
): FiledCopyState {
  if (!confirmedAt || Number.isNaN(confirmedAt.getTime())) return { status: 'never-filed' };

  const since = addenda
    .filter((a) => a.createdAt.getTime() >= confirmedAt.getTime())
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

  return since.length > 0
    ? { status: 'amended', confirmedAt, since }
    : { status: 'current', confirmedAt };
}

/**
 * Which exported documents carry the addenda.
 *
 * Only the ones that ARE the clinical note. The others are deliberately
 * narrower documents and putting chart corrections into them would be a
 * disclosure rather than a completeness fix:
 *
 * A work or school note exists to confirm attendance without clinical detail —
 * its own template text says so — and an addendum reading "corrected dose to
 * 2.5 mg" would put exactly the detail it excludes in front of an employer.
 *
 * A patient-facing summary is written in the patient's language and handed over
 * at a moment in time. Addendum bodies are written for the chart, in clinical
 * shorthand, addressed to another clinician. Appending them raw would be worse
 * for the reader than the omission, and paraphrasing them for a patient is a
 * separate feature with its own risks. The screen says which documents carry
 * corrections rather than leaving it to be discovered.
 */
export function carriesAddenda(format: ClinicalNotePdfFormat): boolean {
  return format === 'clinical-summary' || format === 'soap-note' || format === 'referral-letter';
}

/** The templates that do carry them, for telling the clinician which to use. */
export const ADDENDA_CARRYING_LABELS = [
  'Clinical Note Summary',
  'SOAP Note',
  'Referral Letter',
] as const;

/**
 * The addenda as they appear in an exported document.
 *
 * Chronological, each with when it was written and why. Never merged into the
 * note body: the signed text has to stay readable as what was actually signed,
 * with the corrections after it and visibly separate. A document that quietly
 * folds a later correction into the original paragraph misrepresents the record
 * it is supposed to reproduce.
 */
export function addendaBlocks(
  addenda: readonly NoteAddendum[],
  formatDate: (d: Date) => string,
): Array<{ heading: string; body: string }> {
  return [...addenda]
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((addendum, index) => ({
      heading: `Addendum ${index + 1} — ${formatDate(addendum.createdAt)}`,
      body: `${addendum.body.trim()}\n\nReason for correction: ${addendum.reason.trim()}`,
    }));
}
