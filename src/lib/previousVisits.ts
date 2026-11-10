import { formatClinicTime } from '@/lib/clinicTime';
import { reviewedTextForRole } from '@/lib/noteBody';

/**
 * The patient's last signed visits, as background for a new note.
 *
 * A follow-up is full of references to the visit before it: "the same dose",
 * "better than last time". With the earlier note in front of it, the scribe
 * can write what was meant. What it must not do is copy an old finding into
 * today's note, so the server labels these as background each time it sends
 * them (server/src/ai/previousVisits.ts) and the grounding check is given the
 * same text, so a line that came from an earlier visit is shown as coming
 * from the chart and not as something said today.
 *
 * Only the assessment and the plan, as the clinician left them when they
 * signed: not the transcript, not the history, and never a note that is still
 * a draft.
 */
export interface PreviousVisit {
  /** The clinic's calendar day the note was written, YYYY-MM-DD. */
  date: string;
  assessment: string;
  plan: string;
}

export const PREVIOUS_VISIT_COUNT = 2;
const MAX_PART_CHARS = 1_200;

export interface SignedNoteRow {
  created_at: string;
  notes: string | null;
  sections: unknown;
}

const part = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, MAX_PART_CHARS);

/** `rows` newest first. A signed note with neither an assessment nor a plan has nothing to offer and is skipped. */
export function previousVisitsFrom(rows: readonly SignedNoteRow[]): PreviousVisit[] {
  const visits: PreviousVisit[] = [];
  for (const row of rows) {
    const at = new Date(row.created_at);
    if (Number.isNaN(at.getTime())) continue;
    const assessment = part(reviewedTextForRole(row.notes, row.sections, 'assessment'));
    const plan = part(reviewedTextForRole(row.notes, row.sections, 'plan'));
    if (!assessment && !plan) continue;
    visits.push({ date: formatClinicTime(at, 'yyyy-MM-dd'), assessment, plan });
    if (visits.length === PREVIOUS_VISIT_COUNT) break;
  }
  return visits;
}

/**
 * The same visits as lines of chart material, for the grounding check. It
 * matches on the facts, not the layout, so this need not be worded as the
 * server words its prompt.
 */
export function formatPreviousVisits(visits: readonly PreviousVisit[]): string {
  return visits
    .map((visit) =>
      [`Previous visit ${visit.date}:`, visit.assessment && `Assessment: ${visit.assessment}`, visit.plan && `Plan: ${visit.plan}`]
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n');
}
