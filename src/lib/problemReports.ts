import { supabase } from '@/integrations/supabase/client';

/**
 * A pilot clinician telling the team something went wrong.
 *
 * Stored as a PHI-free pilot metric event (server/migrations/0030): a kind from
 * the closed list below, the screen, and the note or scribe session it is
 * about. There is no free-text field, on purpose: a box beside a clinical note
 * fills with clinical detail, and the metrics table promises it holds none. The
 * operator follows up with the clinician, who has the chart.
 *
 * Unlike a metric, a report is checked and its failure shown. A metric is
 * evidence the clinician never sees; a report is something they chose to send,
 * and telling them it went when it did not would be the worse outcome.
 */

/** Mirrors the CHECK constraint on pilot_metric_events.problem_kind. */
export const PROBLEM_KINDS = [
  'draft_invented',
  'draft_missed',
  'draft_misplaced',
  'transcription_wrong',
  'recording_failed',
  'too_slow',
  'hard_to_use',
  'other',
] as const;
export type ProblemKind = (typeof PROBLEM_KINDS)[number];
export type ProblemScreen = 'scribe' | 'note';

export interface ProblemReport {
  kind: ProblemKind;
  screen: ProblemScreen;
  noteId?: string | null;
  sessionId?: string | null;
}

export async function reportProblem(
  physicianId: string,
  report: ProblemReport,
): Promise<{ error: string | null }> {
  const { error } = await supabase.from('pilot_metric_events').insert({
    physician_id: physicianId,
    event: 'problem_reported',
    problem_kind: report.kind,
    problem_screen: report.screen,
    note_id: report.noteId ?? null,
    session_id: report.sessionId ?? null,
  });
  return { error: error ? error.message || 'The report could not be sent.' : null };
}
