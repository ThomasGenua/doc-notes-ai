/**
 * The patient's last signed visits, as background for a new note.
 *
 * A follow-up visit is full of references to the one before it: "the same
 * dose", "better than last time", "the rash we looked at". Without the earlier
 * note the scribe either drops them or guesses. With it, there is a different
 * risk, and it is the worse one: an old finding copied into today's note as if
 * it had been examined today. So the earlier visits are labelled as background
 * and the note is told, each time, what they may and may not be used for.
 *
 * Only what the caller sends, and only this much of it: at most three visits,
 * each a date with a bounded assessment and plan. Anything else in the field is
 * dropped, not refused: background that is malformed is background the note
 * can be written without.
 */
export interface PreviousVisit {
  date: string;
  assessment: string;
  plan: string;
}

export const MAX_PREVIOUS_VISITS = 3;
const MAX_PART_CHARS = 1_500;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const part = (value: unknown): string =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_PART_CHARS) : '';

export function readPreviousVisits(raw: unknown): PreviousVisit[] {
  if (!Array.isArray(raw)) return [];
  const visits: PreviousVisit[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const { date, assessment, plan } = item as Record<string, unknown>;
    if (typeof date !== 'string' || !DATE.test(date)) continue;
    const visit = { date, assessment: part(assessment), plan: part(plan) };
    if (!visit.assessment && !visit.plan) continue;
    visits.push(visit);
    if (visits.length === MAX_PREVIOUS_VISITS) break;
  }
  return visits;
}

/** The block placed before today's transcript, or '' when there is nothing to place. */
export function previousVisitsToPrompt(raw: unknown): string {
  const visits = readPreviousVisits(raw);
  if (visits.length === 0) return '';
  const lines = visits.map((visit) =>
    [`- ${visit.date}`, visit.assessment && `  Assessment: ${visit.assessment}`, visit.plan && `  Plan: ${visit.plan}`]
      .filter(Boolean)
      .join('\n'),
  );
  return (
    `Previous visits (background only, from this patient's signed notes):\n${lines.join('\n')}\n` +
    `Use the previous visits only to understand what today's conversation refers to ("the same dose", "since last time") ` +
    `and to describe a change when today's conversation mentions one. Never record anything from them as said, found or ` +
    `decided today. If today's transcript does not mention it, it does not belong in today's note.\n\n`
  );
}
