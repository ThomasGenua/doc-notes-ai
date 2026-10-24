/**
 * What is still unfinished, grouped by the encounter it belongs to.
 *
 * The module this replaced (`dayCloseout.ts`, since removed) answered three
 * questions — was the visit documented, was the note signed, did it reach the
 * EMR — and answered them one artefact at a time. That is not how the work presents itself. A single visit can have a
 * recording that was interrupted, a note with autosaved edits nobody
 * reconciled, and a handoff that was never confirmed, and listing those as
 * three unrelated rows asks the clinician to reassemble the encounter in their
 * head at the end of a day, which is exactly when they will not.
 *
 * So this groups by encounter and names one next action per encounter.
 *
 * GROUPING IS BY EXPLICIT LINK ONLY
 *
 * The predecessor matched an unlinked note to an appointment by patient and
 * clinic day, greedily, in time order. That is a guess, and the failure it
 * produces is silent: the note is attached to the wrong one of two visits, the
 * screen goes quiet, and both visits look documented. Two visits by one
 * patient in a day is not an edge case — it is a morning appointment and an
 * afternoon call-back.
 *
 * Here, an artefact joins an encounter only through a foreign key it actually
 * carries. An unlinked note whose patient also has an undocumented visit that
 * day is reported as a link to resolve, not merged into it. Two rows, both
 * true, and one action that fixes both — rather than one row that might be a
 * lie.
 *
 * A walk-in is different from an ambiguity and is treated differently: an
 * unlinked note for a patient with no candidate visit that day is simply a
 * walk-in, and is not flagged.
 *
 * NOTHING HERE INFERS COMPLETION FROM CONTENT
 *
 * `WorklistView` once defined "unsigned" as `treatment_plan IS NULL`, so a
 * signed note with no plan was listed as unsigned and an unsigned draft with a
 * plan was invisible. Status is the only thing consulted. A populated field is
 * not evidence that anybody finished anything.
 *
 * PURE, SO THE RULES CAN BE STATED
 *
 * Every decision is made from plain rows. The screen fetches; this classifies;
 * the tests assert the classification without a database or a browser.
 */
import { clinicDayRange, formatClinicTime } from './clinicTime';
import { RECOVERY_WINDOW_HOURS } from './recordingRecovery';

/**
 * What is outstanding about an encounter.
 *
 * Ordered by how urgently it needs a person, which is also the order the next
 * action is chosen in — see `NEXT_ACTION_PRIORITY`.
 */
export const ENCOUNTER_STAGES = [
  'recording-active',
  'recording-recoverable',
  'needs-link',
  'draft-unreconciled',
  'not-documented',
  'not-signed',
  'not-in-emr',
  'recording-empty',
  'recording-expired',
] as const;
export type EncounterStage = (typeof ENCOUNTER_STAGES)[number];

/**
 * The order a next action is picked in when several things are outstanding.
 *
 * Recoverable audio comes near the top because it is the only item with an
 * expiry: everything else waits, and a recording does not. An active recording
 * outranks even that, because the right response to it is to leave it alone.
 */
const NEXT_ACTION_PRIORITY: EncounterStage[] = [...ENCOUNTER_STAGES];

/**
 * Appointment statuses that mean the patient was seen.
 *
 * `scheduled` and `confirmed` are excluded because the patient may not have
 * arrived; `cancelled` and `no-show` because there is nothing to document.
 */
const VISIT_HAPPENED = new Set(['checked-in', 'in-room', 'with-provider', 'checkout', 'completed']);

/** Note statuses, in the database's vocabulary, that are not yet in the record. */
const UNSIGNED_STATUSES = new Set(['draft', 'transcript_pending', 'soap_pending']);

/**
 * How recently a recording must have been written to for it to be treated as
 * possibly still running somewhere else.
 *
 * The recorder flushes every 30 seconds, so a row touched inside this window
 * is more likely a second tab than an abandonment. Offering "recover" for it
 * would invite a clinician to claim audio that is still being captured.
 */
export const ACTIVE_RECORDING_MINUTES = 3;

export interface FinishDayAppointment {
  id: string;
  patient_id: string | null;
  patient_name: string;
  scheduled_at: string;
  status: string;
  /**
   * The newest non-rejected note filed against the visit, kept by the database.
   * A visit read for context (because a note or recording points at it) is
   * documented even when that note is not among the rows fetched, and this is
   * how the classifier knows not to call it "No note yet".
   */
  documenting_note_id?: string | null;
}

export interface FinishDayNote {
  id: string;
  patient_id: string | null;
  patient_name: string;
  appointment_id: string | null;
  status: string;
  created_at: string;
  updated_at: string;
  version: number | null;
}

/** Only what the list needs: never the draft text itself. */
export interface FinishDayDraft {
  note_id: string;
  base_version: number | null;
  updated_at: string;
}

export interface FinishDayRecording {
  id: string;
  patient_id: string | null;
  patient_name?: string | null;
  appointment_id: string | null;
  /** Count only. The keys themselves are not needed to decide anything here. */
  segment_count: number;
  duration_seconds: number;
  status: string;
  started_at: string;
  updated_at: string;
  /** Set once the clinician has acknowledged that an expired recording is gone. */
  expiry_acknowledged_at?: string | null;
}

export interface FinishDayHandoff {
  note_id: string;
  status: string;
}

export interface FinishDayEncounter {
  /** Stable across refreshes, so a row keeps its place and its focus. */
  key: string;
  patientId: string | null;
  patientName: string;
  /** When the encounter happened: the appointment time, else its earliest artefact. */
  at: Date;
  /** The most recent thing that happened to any of its artefacts. */
  lastActivityAt: Date;
  appointmentId: string | null;
  noteId: string | null;
  recordingId: string | null;
  /** Everything outstanding, in priority order. */
  outstanding: EncounterStage[];
  /** The one the next action is for. */
  stage: EncounterStage;
  carriedOver: boolean;
  /** No appointment at all — a walk-in, not a missing link. */
  walkIn: boolean;
  /** Documentation is needed because the note that existed was rejected. */
  hadRejectedNote: boolean;
  /** When recoverable audio stops being offered. Null when not applicable. */
  recoveryExpiresAt: Date | null;
  /** Seconds of audio captured, when a recording is involved. */
  recordedSeconds: number | null;
  /** Expired recordings the clinician can acknowledge here. Empty unless that is what is outstanding. */
  expiredRecordingIds: string[];
}

function parse(value: string): Date {
  return new Date(value);
}

function sameClinicDay(a: Date, b: Date): boolean {
  return formatClinicTime(a, 'yyyy-MM-dd') === formatClinicTime(b, 'yyyy-MM-dd');
}

/** A note counts as documentation of its visit unless it was rejected. */
function documentsVisit(note: FinishDayNote): boolean {
  return note.status !== 'rejected';
}

interface Bucket {
  key: string;
  patientId: string | null;
  patientName: string;
  appointment: FinishDayAppointment | null;
  /** Stub time for an appointment referenced by an artefact but not fetched. */
  appointmentId: string | null;
  notes: FinishDayNote[];
  recordings: FinishDayRecording[];
}

function bucketFor(buckets: Map<string, Bucket>, key: string, seed: Omit<Bucket, 'notes' | 'recordings'>): Bucket {
  const existing = buckets.get(key);
  if (existing) {
    // A later artefact can supply identity the first one lacked — a recording
    // carries no patient name, a note does.
    if (!existing.patientName && seed.patientName) existing.patientName = seed.patientName;
    if (!existing.patientId && seed.patientId) existing.patientId = seed.patientId;
    if (!existing.appointment && seed.appointment) existing.appointment = seed.appointment;
    return existing;
  }
  const created: Bucket = { ...seed, notes: [], recordings: [] };
  buckets.set(key, created);
  return created;
}

/**
 * How a recording stands, from its own row.
 *
 * Four distinguishable states, and the difference between them decides what a
 * clinician should do. Collapsing them into "unfinished recording" is what
 * makes a screen untrustworthy: an empty row and a recoverable one look
 * identical, so both get dismissed.
 */
export type RecordingStage = Extract<
  EncounterStage,
  'recording-active' | 'recording-recoverable' | 'recording-empty' | 'recording-expired'
>;

export function recordingStage(recording: FinishDayRecording, now: Date): RecordingStage | null {
  if (recording.status === 'claimed' || recording.status === 'discarded') return null;
  // Acknowledged once, it is done: nothing the clinician can do to an expired
  // recording clears it any other way.
  if (recording.status === 'expired') return recording.expiry_acknowledged_at ? null : 'recording-expired';
  if (recording.status !== 'recording') return null;

  const age = now.getTime() - Date.parse(recording.updated_at);

  // Recency is checked BEFORE emptiness, and the order matters. The recorder
  // flushes every 30 seconds, so a recording that started moments ago has no
  // segment yet — and calling that "captured nothing" would put a live
  // encounter on the screen as an abandoned one, which is the version of this
  // a clinician would dismiss.
  //
  // A row from the future, or an unparseable date, is not evidence of
  // anything, and is treated the same way: nothing is claimed on it.
  if (!Number.isFinite(age) || age < 0) return 'recording-active';
  if (age <= ACTIVE_RECORDING_MINUTES * 60 * 1000) return 'recording-active';

  // Quiet for a while and nothing was ever written: the microphone was opened
  // and closed. There is nothing to recover.
  if (recording.segment_count < 1) return 'recording-empty';

  if (age <= RECOVERY_WINDOW_HOURS * 60 * 60 * 1000) return 'recording-recoverable';
  return 'recording-expired';
}

export function recoveryExpiry(recording: FinishDayRecording): Date | null {
  const updated = Date.parse(recording.updated_at);
  if (!Number.isFinite(updated)) return null;
  return new Date(updated + RECOVERY_WINDOW_HOURS * 60 * 60 * 1000);
}

export interface FinishDayInput {
  appointments: FinishDayAppointment[];
  notes: FinishDayNote[];
  drafts: FinishDayDraft[];
  recordings: FinishDayRecording[];
  handoffs: FinishDayHandoff[];
  /** The clinic day being finished. */
  day: Date;
  now?: Date;
}

export function buildFinishDay(input: FinishDayInput): FinishDayEncounter[] {
  const { appointments, notes, drafts, recordings, handoffs, day } = input;
  const now = input.now ?? new Date();
  const { start } = clinicDayRange(day);

  const confirmed = new Set(
    handoffs.filter((h) => h.status === 'export_confirmed').map((h) => h.note_id),
  );
  const draftByNote = new Map(drafts.map((d) => [d.note_id, d]));

  // Visits that already have documentation, by either route: the database's
  // own record of it, or a non-rejected note among the rows.
  const documentedVisits = new Set<string>();
  for (const appointment of appointments) {
    if (appointment.documenting_note_id) documentedVisits.add(appointment.id);
  }
  for (const note of notes) {
    if (note.appointment_id && documentsVisit(note)) documentedVisits.add(note.appointment_id);
  }

  const buckets = new Map<string, Bucket>();

  // 1. Every visit that happened is an encounter, documented or not.
  for (const appointment of appointments) {
    if (!VISIT_HAPPENED.has(appointment.status)) continue;
    bucketFor(buckets, `appointment:${appointment.id}`, {
      key: `appointment:${appointment.id}`,
      patientId: appointment.patient_id,
      patientName: appointment.patient_name,
      appointment,
      appointmentId: appointment.id,
    });
  }

  // 2. Notes join through appointment_id, or stand alone.
  for (const note of notes) {
    const key = note.appointment_id ? `appointment:${note.appointment_id}` : `note:${note.id}`;
    const bucket = bucketFor(buckets, key, {
      key,
      patientId: note.patient_id,
      patientName: note.patient_name,
      appointment: null,
      appointmentId: note.appointment_id,
    });
    bucket.notes.push(note);
  }

  // 3. Recordings likewise. A recording carries no note reference, so an
  //    unlinked one is its own encounter rather than being guessed onto a note.
  for (const recording of recordings) {
    const stage = recordingStage(recording, now);
    if (stage === null) continue;
    // An expired recording is a loss worth mentioning only while the visit it
    // belonged to has no note. Once one exists, the encounter is documented
    // and the missing audio is no longer something to act on.
    if (stage === 'recording-expired' && recording.appointment_id && documentedVisits.has(recording.appointment_id)) {
      continue;
    }
    const key = recording.appointment_id
      ? `appointment:${recording.appointment_id}`
      : `recording:${recording.id}`;
    const bucket = bucketFor(buckets, key, {
      key,
      patientId: recording.patient_id,
      patientName: recording.patient_name ?? '',
      appointment: null,
      appointmentId: recording.appointment_id,
    });
    bucket.recordings.push(recording);
  }

  // Which visits still have nothing documenting them — needed both for the
  // not-documented stage and to tell an ambiguity from a walk-in.
  const undocumentedVisits = [...buckets.values()].filter(
    (b) => b.appointment && !documentedVisits.has(b.appointment.id) && !b.notes.some(documentsVisit),
  );

  const encounters: FinishDayEncounter[] = [];

  for (const bucket of buckets.values()) {
    const outstanding: EncounterStage[] = [];
    let hadRejectedNote = false;
    let recoveryExpiresAt: Date | null = null;
    let recordedSeconds: number | null = null;
    let expiredRecordingIds: string[] = [];

    // --- recordings ---------------------------------------------------------
    // The most advanced state wins: a bucket with one recoverable recording and
    // one empty one has audio to recover, and saying "nothing was captured"
    // would be false.
    const stages = bucket.recordings
      .map((r) => ({ r, stage: recordingStage(r, now) }))
      .filter((x): x is { r: FinishDayRecording; stage: RecordingStage } => x.stage !== null);
    for (const candidate of ['recording-active', 'recording-recoverable', 'recording-empty', 'recording-expired'] as const) {
      const hit = stages.find((s) => s.stage === candidate);
      if (!hit) continue;
      outstanding.push(candidate);
      recordedSeconds = hit.r.duration_seconds;
      if (candidate === 'recording-recoverable') recoveryExpiresAt = recoveryExpiry(hit.r);
      if (candidate === 'recording-expired') {
        expiredRecordingIds = stages.filter((x) => x.stage === 'recording-expired').map((x) => x.r.id);
      }
      break;
    }

    // --- documentation ------------------------------------------------------
    const documenting = bucket.notes.filter(documentsVisit);
    hadRejectedNote = bucket.notes.some((n) => n.status === 'rejected');

    if (bucket.appointment && documenting.length === 0 && !documentedVisits.has(bucket.appointment.id)) {
      outstanding.push('not-documented');
    }

    for (const note of documenting) {
      const draft = draftByNote.get(note.id);
      const unsigned = UNSIGNED_STATUSES.has(note.status);
      // A draft row exists only while there are autosaved edits the editor has
      // not reconciled — it is deleted on save and on discard. Its presence is
      // the signal; the text is never read here.
      //
      // Only for an unsigned note. A signed note's text cannot change, so a
      // draft left behind from before it was signed is stale, not unfinished:
      // reporting it would ask the clinician to review edits to a note that no
      // longer accepts any.
      if (draft && unsigned && !outstanding.includes('draft-unreconciled')) {
        outstanding.push('draft-unreconciled');
      }
      if (unsigned && !outstanding.includes('not-signed')) {
        outstanding.push('not-signed');
      }
      if (note.status === 'approved' && !confirmed.has(note.id) && !outstanding.includes('not-in-emr')) {
        outstanding.push('not-in-emr');
      }
    }

    // --- the link ------------------------------------------------------------
    // An unlinked artefact whose patient also has an undocumented visit that
    // day is a link the clinician has to resolve. With no such visit it is a
    // walk-in, which is ordinary and is not flagged.
    const walkIn = bucket.appointmentId === null;
    if (walkIn && bucket.patientId) {
      const artefactAt = earliestActivity(bucket);
      const candidate = undocumentedVisits.some(
        (v) =>
          v.patientId === bucket.patientId &&
          v.appointment &&
          sameClinicDay(parse(v.appointment.scheduled_at), artefactAt),
      );
      if (candidate) outstanding.push('needs-link');
    }

    if (outstanding.length === 0) continue;

    const at = bucket.appointment ? parse(bucket.appointment.scheduled_at) : earliestActivity(bucket);
    const stage = NEXT_ACTION_PRIORITY.find((s) => outstanding.includes(s)) ?? outstanding[0]!;

    encounters.push({
      key: bucket.key,
      patientId: bucket.patientId,
      patientName: bucket.patientName || 'Patient not identified',
      at,
      lastActivityAt: lastActivity(bucket, at),
      appointmentId: bucket.appointmentId,
      // A visit documented by a note that was not among the rows (it is signed
      // and confirmed, so nothing about it was outstanding) still opens that
      // note rather than offering to start a second one.
      noteId: pickNote(documenting, bucket.notes) ?? bucket.appointment?.documenting_note_id ?? null,
      recordingId: stages[0]?.r.id ?? null,
      outstanding: NEXT_ACTION_PRIORITY.filter((s) => outstanding.includes(s)),
      stage,
      carriedOver: at.getTime() < start.getTime(),
      walkIn,
      hadRejectedNote,
      recoveryExpiresAt,
      recordedSeconds,
      expiredRecordingIds,
    });
  }

  return encounters.sort(compare);
}

/** The note a row should open: the one being worked on, else whatever exists. */
function pickNote(documenting: FinishDayNote[], all: FinishDayNote[]): string | null {
  const newest = [...documenting].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  if (newest) return newest.id;
  const any = [...all].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  return any?.id ?? null;
}

function earliestActivity(bucket: Bucket): Date {
  const times = [
    ...bucket.notes.map((n) => Date.parse(n.created_at)),
    ...bucket.recordings.map((r) => Date.parse(r.started_at)),
  ].filter((t) => Number.isFinite(t));
  return new Date(times.length ? Math.min(...times) : Date.now());
}

function lastActivity(bucket: Bucket, fallback: Date): Date {
  const times = [
    ...bucket.notes.map((n) => Date.parse(n.updated_at)),
    ...bucket.recordings.map((r) => Date.parse(r.updated_at)),
  ].filter((t) => Number.isFinite(t));
  return new Date(times.length ? Math.max(...times) : fallback.getTime());
}

const STAGE_RANK = new Map(ENCOUNTER_STAGES.map((s, i) => [s, i]));

/**
 * Urgency first, then oldest first.
 *
 * Carried-over work sorts ahead of today's inside a stage for free: it is
 * older.
 */
function compare(a: FinishDayEncounter, b: FinishDayEncounter): number {
  const stage = (STAGE_RANK.get(a.stage) ?? 0) - (STAGE_RANK.get(b.stage) ?? 0);
  if (stage !== 0) return stage;
  const time = a.at.getTime() - b.at.getTime();
  if (time !== 0) return time;
  return a.key.localeCompare(b.key);
}

export function countByStage(encounters: FinishDayEncounter[]): Record<EncounterStage, number> {
  const counts = Object.fromEntries(ENCOUNTER_STAGES.map((s) => [s, 0])) as Record<EncounterStage, number>;
  for (const e of encounters) counts[e.stage] += 1;
  return counts;
}

export const STAGE_LABELS: Record<EncounterStage, string> = {
  'recording-active': 'Recording may still be running',
  'recording-recoverable': 'Recording interrupted',
  'needs-link': 'Encounter link unresolved',
  'draft-unreconciled': 'Saved edits not reviewed',
  'not-documented': 'No note yet',
  'not-signed': 'Note not signed',
  'not-in-emr': 'Not confirmed in the EMR',
  'recording-empty': 'Recording captured nothing',
  'recording-expired': 'Recording no longer available',
};

export const STAGE_ACTIONS: Record<EncounterStage, string> = {
  'recording-active': 'Open the encounter',
  'recording-recoverable': 'Recover recording',
  'needs-link': 'Resolve encounter link',
  'draft-unreconciled': 'Review saved edits',
  'not-documented': 'Start the note',
  'not-signed': 'Continue note',
  'not-in-emr': 'Record EMR handoff',
  'recording-empty': 'Open the encounter',
  'recording-expired': 'Open the encounter',
};

/** What each stage means, said plainly enough to act on without guessing. */
export const STAGE_HINTS: Record<EncounterStage, string> = {
  'recording-active':
    'Written to moments ago, so it may be recording in another tab or on another device. Nothing has been claimed.',
  'recording-recoverable':
    'Audio was captured and the recording stopped without being attached to a note. It can still be recovered.',
  'needs-link':
    'This is not linked to a visit, and the same patient has a visit that day with no note. Which encounter it belongs to is not recorded.',
  'draft-unreconciled':
    'Autosaved edits exist that were never reconciled with the saved note.',
  'not-documented': 'The patient was seen and nothing documents the visit.',
  'not-signed': 'A draft exists and has not been signed.',
  'not-in-emr':
    'Signed, but the ledger has no confirmation that it was filed in the EMR. Copying or downloading is not filing.',
  'recording-empty': 'The microphone was opened and no audio was captured. There is nothing to recover.',
  'recording-expired':
    'The audio is past the recovery window or has been removed under the retention policy.',
};

/** Which encounters the screen is showing. Held by the parent so it survives
 * opening a note and coming back. */
export interface FinishDayFilters {
  when: 'all' | 'today' | 'carried-over';
  stage: EncounterStage | 'all';
}

export const DEFAULT_FINISH_DAY_FILTERS: FinishDayFilters = { when: 'all', stage: 'all' };

/** The rows a filter admits. Pure, so the screen's filtering is testable. */
export function applyFinishDayFilters(
  encounters: readonly FinishDayEncounter[],
  filters: FinishDayFilters,
): FinishDayEncounter[] {
  return encounters.filter((e) => {
    if (filters.when === 'today' && e.carriedOver) return false;
    if (filters.when === 'carried-over' && !e.carriedOver) return false;
    if (filters.stage !== 'all' && e.stage !== filters.stage) return false;
    return true;
  });
}
