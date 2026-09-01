/**
 * What is still open at the end of a clinic day.
 *
 * The pilot's promise is that an encounter becomes a signed note in the
 * clinic's EMR. Three things can stop that, and none of them announce
 * themselves: a visit that was never documented, a draft that was never
 * signed, and a signed note that never reached the EMR. Each is invisible on
 * the screen where it happened — the schedule shows the appointment as
 * "completed" whether or not a note exists, the note list shows a draft
 * indistinguishable from one being worked on right now, and the handoff
 * ledger only exists on the note it belongs to.
 *
 * WHY THIS IS A PURE FUNCTION AND NOT A QUERY
 *
 * The classification is the part that can be wrong in a way nobody notices.
 * `WorklistView` already offers "unsigned notes" and defines them as
 * `treatment_plan IS NULL` — a note that is signed but has no plan is listed
 * as unsigned, and an unsigned draft that has a plan is not listed at all.
 * That is what an unverified classification buried in a fetch looks like
 * after a few months. Everything here is decided from plain data so the
 * tests can state the rules.
 *
 * WHAT IT DOES NOT DO
 *
 * It writes nothing, signs nothing and sends nothing. Every item is a link to
 * the screen where the clinician does the work.
 */
import { clinicDayRange, formatClinicTime } from './clinicTime';

export type CloseoutStage = 'not-documented' | 'not-signed' | 'not-in-emr';

/**
 * Appointment statuses that mean the patient was seen.
 *
 * `scheduled` and `confirmed` are excluded because the patient may simply not
 * have arrived yet; `cancelled` and `no-show` because there is nothing to
 * document. The remaining five are all past check-in.
 */
const VISIT_HAPPENED = new Set([
  'checked-in',
  'in-room',
  'with-provider',
  'checkout',
  'completed',
]);

/**
 * Note statuses, in the database's vocabulary, that mean the note is not yet
 * part of the record. `rejected` is deliberately absent: a rejected note has
 * been acted on, so it is not sitting in a signing queue. It does not count as
 * documentation either — see `documentsVisit` — so the encounter it came from
 * resurfaces as undocumented rather than disappearing.
 */
const UNSIGNED_STATUSES = new Set(['draft', 'transcript_pending', 'soap_pending']);

export interface CloseoutAppointment {
  id: string;
  patient_id: string | null;
  patient_name: string;
  scheduled_at: string;
  status: string;
}

export interface CloseoutNote {
  id: string;
  patient_id: string | null;
  patient_name: string;
  appointment_id: string | null;
  /** The database's status vocabulary, not the UI's. */
  status: string;
  created_at: string;
}

export interface CloseoutHandoff {
  note_id: string;
  status: string;
}

export interface CloseoutItem {
  key: string;
  stage: CloseoutStage;
  patientName: string;
  patientId: string | null;
  appointmentId: string | null;
  noteId: string | null;
  /** When the work appeared: the appointment time, or the note's creation. */
  at: Date;
  /** Outstanding from a day before the one being closed out. */
  carriedOver: boolean;
}

/** A note is documentation of a visit unless it was rejected. */
function documentsVisit(note: CloseoutNote): boolean {
  return note.status !== 'rejected';
}

function isUnsigned(note: CloseoutNote): boolean {
  return UNSIGNED_STATUSES.has(note.status);
}

/**
 * Both arguments are instants, so the comparison is on the clinic-local
 * calendar date of each. `clinicDayRange` is not usable here: it reads the
 * *local* calendar fields of the Date it is given, which is right for a date
 * picker's value and wrong for a timestamp. A note saved at 21:00 in Toronto
 * is already tomorrow in UTC, and on a CI runner set to UTC that is the day it
 * would have been bucketed into.
 */
function sameClinicDay(a: Date, b: Date): boolean {
  return formatClinicTime(a, 'yyyy-MM-dd') === formatClinicTime(b, 'yyyy-MM-dd');
}

/**
 * Which appointment each note covers.
 *
 * `appointment_id` is authoritative when the scribe was started from the
 * schedule. It is null when the clinician started recording without picking an
 * appointment, which the scribe permits, so a note with no link still has to
 * be able to cover a visit or every such encounter would be reported as
 * undocumented.
 *
 * The fallback is same patient, same clinic day, and it is a GREEDY ONE-TO-ONE
 * assignment in time order rather than a filter. Two visits by one patient in
 * a day with a single unlinked note is genuinely one documented visit and one
 * undocumented one; matching by patient alone would clear both and hide the
 * gap, which is the direction of error that matters here.
 */
function coveredAppointmentIds(
  appointments: CloseoutAppointment[],
  notes: CloseoutNote[],
): Set<string> {
  const covered = new Set<string>();
  const usable = notes.filter(documentsVisit);

  for (const note of usable) {
    if (note.appointment_id) covered.add(note.appointment_id);
  }

  const unlinked = usable
    .filter((n) => !n.appointment_id && n.patient_id)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));

  const open = appointments
    .filter((a) => VISIT_HAPPENED.has(a.status) && a.patient_id && !covered.has(a.id))
    .sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at));

  for (const note of unlinked) {
    const created = new Date(note.created_at);
    const match = open.find(
      (a) =>
        !covered.has(a.id) &&
        a.patient_id === note.patient_id &&
        sameClinicDay(new Date(a.scheduled_at), created),
    );
    if (match) covered.add(match.id);
  }

  return covered;
}

const STAGE_RANK: Record<CloseoutStage, number> = {
  'not-documented': 0,
  'not-signed': 1,
  'not-in-emr': 2,
};

/**
 * Workflow order first, then oldest first inside each stage.
 *
 * Carried-over work sorts ahead of today's for free: it is older.
 */
function compare(a: CloseoutItem, b: CloseoutItem): number {
  const stage = STAGE_RANK[a.stage] - STAGE_RANK[b.stage];
  if (stage !== 0) return stage;
  const time = a.at.getTime() - b.at.getTime();
  if (time !== 0) return time;
  return a.key.localeCompare(b.key);
}

export function buildCloseout(input: {
  /** Appointments on the day being closed out. */
  appointments: CloseoutAppointment[];
  /** Notes on that day and, for carry-over, the days before it. */
  notes: CloseoutNote[];
  /** Handoff ledger rows for those notes. Absent means never attempted. */
  handoffs: CloseoutHandoff[];
  /** The clinic day being closed out. */
  day: Date;
}): CloseoutItem[] {
  const { appointments, notes, handoffs, day } = input;
  const { start } = clinicDayRange(day);
  const confirmed = new Set(
    handoffs.filter((h) => h.status === 'export_confirmed').map((h) => h.note_id),
  );

  const items: CloseoutItem[] = [];

  const covered = coveredAppointmentIds(appointments, notes);
  for (const appointment of appointments) {
    if (!VISIT_HAPPENED.has(appointment.status)) continue;
    if (covered.has(appointment.id)) continue;
    const at = new Date(appointment.scheduled_at);
    items.push({
      key: `appointment:${appointment.id}`,
      stage: 'not-documented',
      patientName: appointment.patient_name,
      patientId: appointment.patient_id,
      appointmentId: appointment.id,
      noteId: null,
      at,
      carriedOver: at.getTime() < start.getTime(),
    });
  }

  for (const note of notes) {
    const at = new Date(note.created_at);
    const carriedOver = at.getTime() < start.getTime();
    if (isUnsigned(note)) {
      items.push({
        key: `note:${note.id}`,
        stage: 'not-signed',
        patientName: note.patient_name,
        patientId: note.patient_id,
        appointmentId: note.appointment_id,
        noteId: note.id,
        at,
        carriedOver,
      });
      continue;
    }
    if (note.status === 'approved' && !confirmed.has(note.id)) {
      items.push({
        key: `handoff:${note.id}`,
        stage: 'not-in-emr',
        patientName: note.patient_name,
        patientId: note.patient_id,
        appointmentId: note.appointment_id,
        noteId: note.id,
        at,
        carriedOver,
      });
    }
  }

  return items.sort(compare);
}

export function countByStage(items: CloseoutItem[]): Record<CloseoutStage, number> {
  const counts: Record<CloseoutStage, number> = {
    'not-documented': 0,
    'not-signed': 0,
    'not-in-emr': 0,
  };
  for (const item of items) counts[item.stage] += 1;
  return counts;
}

export const STAGE_LABELS: Record<CloseoutStage, string> = {
  'not-documented': 'No note yet',
  'not-signed': 'Draft not signed',
  'not-in-emr': 'Not confirmed in the EMR',
};

export const STAGE_ACTIONS: Record<CloseoutStage, string> = {
  'not-documented': 'Start the note',
  'not-signed': 'Finish and sign',
  'not-in-emr': 'Record the handoff',
};
