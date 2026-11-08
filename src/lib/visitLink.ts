import { supabase } from '@/integrations/supabase/client';
import { clinicDayRange, clinicToday } from './clinicTime';

/**
 * Which visit a note documents.
 *
 * A note written from New Note, or from the scribe without starting the
 * encounter on the schedule, carried no `appointment_id`, and nothing on any
 * screen could set one afterwards — so Finish my day flagged it "Encounter link
 * unresolved" for ever, next to a visit it said had no note. The link is offered
 * where the note is edited, and made automatically only when there is nothing to
 * choose between.
 *
 * Signed notes are not touched: the encounter-identity trigger and
 * `enforce_patient_note_integrity` refuse a change to `appointment_id` once a
 * note is signed, and that is the rule, not an obstacle.
 */

/** Statuses that mean the patient was seen; mirrors Finish my day's classifier. */
export const VISIT_SEEN = ['checked-in', 'in-room', 'with-provider', 'checkout', 'completed'] as const;

/** Seen and not finished: the patient is in the building, being worked on. */
const UNDER_WAY: ReadonlySet<string> = new Set(['checked-in', 'in-room', 'with-provider', 'checkout']);

export interface LinkableVisit {
  id: string;
  patientId: string;
  scheduledAt: Date;
  status: string;
  appointmentType: string;
}

/** A note documents its visit unless it was rejected — the rule Finish my day uses. */
function documentsVisit(note: { status: string }): boolean {
  return note.status !== 'rejected';
}

/**
 * The visit to link automatically: the only one under way.
 *
 * Two visits under way is a choice the clinician has to make, and none under way
 * (a completed one, or nothing) is a walk-in or a note written afterwards —
 * guessing in either case files a note against the wrong visit, which is worse
 * than a link that is offered and not taken.
 */
export function pickVisitToAutoLink(visits: readonly LinkableVisit[]): LinkableVisit | null {
  const underWay = visits.filter((visit) => UNDER_WAY.has(visit.status));
  return underWay.length === 1 ? underWay[0]! : null;
}

interface AppointmentRow {
  id: string;
  patient_id: string;
  scheduled_at: string;
  status: string;
  appointment_type: string | null;
}

/**
 * This patient's visits on the clinic day of `when` that a note could document:
 * seen, and not already documented by a different note.
 *
 * `ownNoteId` is the note being edited, so the visit it already documents stays
 * on offer to it. Read failures return nothing rather than a guess.
 */
export async function fetchLinkableVisits(args: {
  physicianId: string;
  patientId: string;
  when: Date;
  ownNoteId?: string | null;
}): Promise<LinkableVisit[]> {
  const { start, end } = clinicDayRange(clinicToday(args.when));
  const { data: visits, error } = await supabase
    .from('appointments')
    .select('id, patient_id, scheduled_at, status, appointment_type')
    .eq('physician_id', args.physicianId)
    .eq('patient_id', args.patientId)
    .gte('scheduled_at', start.toISOString())
    .lt('scheduled_at', end.toISOString())
    .in('status', [...VISIT_SEEN])
    .order('scheduled_at', { ascending: true });
  if (error || !visits?.length) return [];

  const rows = visits as unknown as AppointmentRow[];
  const { data: notes, error: notesError } = await supabase
    .from('patient_notes')
    .select('id, appointment_id, status')
    .in('appointment_id', rows.map((row) => row.id));
  // Without knowing which visits already have a note, offering any of them
  // could put two notes on one visit.
  if (notesError) return [];

  const documented = new Set(
    ((notes ?? []) as unknown as Array<{ id: string; appointment_id: string | null; status: string }>)
      .filter((note) => note.id !== args.ownNoteId && documentsVisit(note))
      .map((note) => note.appointment_id),
  );
  return rows
    .filter((row) => !documented.has(row.id))
    .map((row) => ({
      id: row.id,
      patientId: row.patient_id,
      scheduledAt: new Date(row.scheduled_at),
      status: row.status,
      appointmentType: row.appointment_type ?? '',
    }));
}
