import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { clinicDayRange, formatClinicTime } from '@/lib/clinicTime';
import {
  buildFinishDay,
  type FinishDayAppointment,
  type FinishDayDraft,
  type FinishDayEncounter,
  type FinishDayHandoff,
  type FinishDayNote,
  type FinishDayRecording,
} from '@/lib/finishDay';

/**
 * Reading what the finish-my-day screen needs: the unfinished work, and only that.
 *
 * ASK FOR THE UNFINISHED, NOT FOR EVERYTHING
 *
 * The first version read every visit and every note the clinician had ever
 * written, a page of each, and worked out in the browser which were unfinished.
 * The pages did not line up — the hundredth note of one list has nothing to do
 * with the hundredth visit of another — so after about a hundred of either the
 * "cut short" banner was permanent, and a documented visit whose note fell
 * outside its page was reported as "No note yet", which invites a duplicate.
 *
 * Now each source is asked for the unfinished directly:
 *
 *   - visits that happened and have no documenting note
 *     (appointments.documenting_note_id, kept by the database);
 *   - notes that are not signed;
 *   - signed notes whose EMR handoff is not confirmed;
 *   - recordings still open, or expired and not yet acknowledged.
 *
 * What the classifier needs around them is then read by id, in batches — the
 * notes filed against those visits, the same patients' unlinked notes (so a
 * "link unresolved" can still be told from a walk-in), the visits the notes
 * point at, the autosaved drafts of the unsigned notes, and the handoff status
 * of the signed ones. A finished day therefore reads an empty first page and
 * can say so, however much history there is behind it.
 *
 * STATUS, NOT AGE
 *
 * An unsigned note from three months ago is the one most likely to have been
 * forgotten. The first-page queries carry no lower date bound; what bounds
 * them is a page size, and running out of page is REPORTED rather than
 * absorbed.
 *
 * PARTIAL IS NOT EMPTY
 *
 * Each source is tracked separately: whether it could be read at all, and
 * whether it was read to the end. "All caught up" is only ever shown when
 * every source answered and every source was exhausted. A screen that
 * certifies a clean day off the back of a failed query is worse than no
 * screen, because the action taken on it is going home.
 *
 * LATE ANSWERS ARE DROPPED
 *
 * A reload, a page-size change or a different signed-in account all supersede
 * whatever is in flight. Responses carry the token of the request that asked
 * for them and are discarded unless it is still the current one — otherwise a
 * slow first query can overwrite a fast second one and put a previous
 * account's work on screen.
 *
 * ONE WRITE
 *
 * Acknowledging an expired recording is the only thing this hook writes. The
 * audio is gone and nothing the clinician can do brings it back; acknowledging
 * says they know.
 */

export const FINISH_DAY_PAGE_SIZE = 100;

/** Ids per `in` filter: bounded so a URL stays short however long the list is. */
export const FINISH_DAY_ID_BATCH = 100;

/** The most rows the data API returns for one request. Reaching it means there may be more. */
const ROW_CEILING = 1000;

export type FinishDaySourceName =
  | 'appointments'
  | 'notes'
  | 'drafts'
  | 'recordings'
  | 'handoffs'
  | 'patients';

export interface FinishDaySourceState {
  name: FinishDaySourceName;
  /** Human wording for what could not be read. Null when it was read. */
  error: string | null;
  /** False when a page limit was hit, so there is more behind this list. */
  complete: boolean;
}

export interface FinishDayState {
  encounters: FinishDayEncounter[] | null;
  sources: FinishDaySourceState[];
  loading: boolean;
  /** Every source answered. */
  allSourcesRead: boolean;
  /** Every source answered AND was read to the end. */
  complete: boolean;
  pageSize: number;
  reload: () => void;
  loadMore: () => void;
  /** Marks expired recordings as acknowledged, then reloads. Resolves false if it could not be saved. */
  acknowledgeExpired: (recordingIds: string[]) => Promise<boolean>;
}

/** Catalog source strings; the day close-out passes them through ui() inside its sentences. */
export const SOURCE_LABELS: Record<FinishDaySourceName, string> = {
  appointments: 'the schedule',
  notes: 'notes',
  drafts: 'autosaved edits',
  recordings: 'recordings',
  handoffs: 'the EMR handoff ledger',
  patients: 'patient names',
};

export function sourceLabel(name: FinishDaySourceName): string {
  return SOURCE_LABELS[name];
}

/** Statuses that mean the patient was seen; mirrors the classifier's set. */
const VISIT_HAPPENED = ['checked-in', 'in-room', 'with-provider', 'checkout', 'completed'];
const UNSIGNED = ['draft', 'transcript_pending', 'soap_pending'];
/** Recording rows that can still be outstanding. Claimed and discarded are done. */
const OPEN_RECORDING_STATUSES = ['recording', 'expired'];

// The column lists are written out at each call site rather than shared: the
// query checker reads string literals, and a constant would hide them from it.

interface BatchRead<T> {
  rows: T[];
  failed: boolean;
  /** A batch came back as full as the API will send, so there may be more. */
  capped: boolean;
}

/**
 * Reads rows for a list of ids, a batch at a time.
 *
 * An empty list is not queried. An empty `in` is a question with no answer, and
 * its result would be indistinguishable from "nothing found".
 */
async function readByIds<T>(
  ids: ReadonlyArray<string | null | undefined>,
  query: (batch: string[]) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
): Promise<BatchRead<T>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += FINISH_DAY_ID_BATCH) {
    batches.push(unique.slice(i, i + FINISH_DAY_ID_BATCH));
  }
  const answers = await Promise.all(batches.map((batch) => query(batch)));
  const result: BatchRead<T> = { rows: [], failed: false, capped: false };
  for (const answer of answers) {
    if (answer.error) {
      result.failed = true;
      continue;
    }
    const rows = (answer.data ?? []) as T[];
    if (rows.length >= ROW_CEILING) result.capped = true;
    result.rows.push(...rows);
  }
  return result;
}

function uniqueById<T extends { id: string }>(rows: readonly T[]): T[] {
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}

/** The clinic calendar day an instant falls on, as a date the day-range helpers take. */
function clinicDayOf(instant: string): Date {
  return new Date(`${formatClinicTime(new Date(instant), 'yyyy-MM-dd')}T12:00:00`);
}

export function useFinishDay(day: Date): FinishDayState {
  const { user } = useAuth();
  const [encounters, setEncounters] = useState<FinishDayEncounter[] | null>(null);
  const [sources, setSources] = useState<FinishDaySourceState[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageSize, setPageSize] = useState(FINISH_DAY_PAGE_SIZE);

  /** The request whose answer is wanted. Anything else is dropped. */
  const latest = useRef(0);

  const dayKey = day.getTime();

  const load = useCallback(
    async (size: number) => {
      const token = latest.current + 1;
      latest.current = token;
      const owner = user?.id ?? null;

      if (!owner) {
        setEncounters(null);
        setSources([]);
        setLoading(false);
        return;
      }

      setLoading(true);
      const { end } = clinicDayRange(new Date(dayKey));
      const endIso = end.toISOString();
      const state: FinishDaySourceState[] = [];

      // 1. The four questions that name unfinished work. No lower date bound:
      //    an undocumented visit from last month is exactly what this screen is
      //    for, and a date window is how it was being lost.
      const [visitsRead, unsignedRead, unconfirmedRead, recordingsRead] = await Promise.all([
        supabase
          .from('appointments')
          .select('id, patient_id, patient_name, scheduled_at, status, documenting_note_id')
          .eq('physician_id', owner)
          .in('status', VISIT_HAPPENED)
          .is('documenting_note_id', null)
          .lt('scheduled_at', endIso)
          .order('scheduled_at', { ascending: false })
          .limit(size),
        supabase
          .from('patient_notes')
          .select('id, patient_id, patient_name, appointment_id, status, created_at, updated_at, version')
          .eq('physician_id', owner)
          .in('status', UNSIGNED)
          .lt('created_at', endIso)
          .order('created_at', { ascending: false })
          .limit(size),
        supabase
          .from('emr_handoffs')
          .select('note_id, status')
          .eq('physician_id', owner)
          .neq('status', 'export_confirmed')
          .order('created_at', { ascending: false })
          .limit(size),
        supabase
          .from('encounter_recordings')
          .select('id, patient_id, appointment_id, segment_keys, duration_seconds, status, started_at, updated_at, expiry_acknowledged_at')
          .eq('physician_id', owner)
          .in('status', OPEN_RECORDING_STATUSES)
          .is('expiry_acknowledged_at', null)
          .order('updated_at', { ascending: false })
          .limit(size),
      ]);

      const visits = (visitsRead.data ?? []) as unknown as FinishDayAppointment[];
      const unsigned = (unsignedRead.data ?? []) as unknown as FinishDayNote[];
      const unconfirmed = (unconfirmedRead.data ?? []) as unknown as FinishDayHandoff[];
      const recordingRowsRaw = (recordingsRead.data ?? []) as unknown as Array<Record<string, unknown>>;

      // 2. What the classifier needs around them, by id.
      const visitDays = visits.map((v) => clinicDayRange(clinicDayOf(v.scheduled_at)));
      const earliest = visitDays.length ? new Date(Math.min(...visitDays.map((d) => d.start.getTime()))) : null;
      const latestEnd = visitDays.length ? new Date(Math.max(...visitDays.map((d) => d.end.getTime()))) : null;

      const [signedRead, filedRead, unlinkedRead] = await Promise.all([
        // Signed notes whose handoff is not confirmed.
        readByIds<FinishDayNote>(unconfirmed.map((h) => h.note_id), (batch) =>
          supabase
            .from('patient_notes')
            .select('id, patient_id, patient_name, appointment_id, status, created_at, updated_at, version')
            .eq('physician_id', owner)
            .in('id', batch)
            .eq('status', 'approved')
            .limit(ROW_CEILING),
        ),
        // Every note filed against those visits: a rejected one is why a visit
        // is undocumented, and the screen says so.
        readByIds<FinishDayNote>(visits.map((v) => v.id), (batch) =>
          supabase
            .from('patient_notes')
            .select('id, patient_id, patient_name, appointment_id, status, created_at, updated_at, version')
            .eq('physician_id', owner)
            .in('appointment_id', batch)
            .limit(ROW_CEILING),
        ),
        // The same patients' notes that are filed against no visit, on the days
        // of those visits — so a note that may belong to one is reported as a
        // link to resolve, not lost.
        earliest && latestEnd
          ? readByIds<FinishDayNote>(visits.map((v) => v.patient_id), (batch) =>
              supabase
                .from('patient_notes')
                .select('id, patient_id, patient_name, appointment_id, status, created_at, updated_at, version')
                .eq('physician_id', owner)
                .in('patient_id', batch)
                .is('appointment_id', null)
                .gte('created_at', earliest.toISOString())
                .lt('created_at', latestEnd.toISOString())
                .limit(ROW_CEILING),
            )
          : Promise.resolve<BatchRead<FinishDayNote>>({ rows: [], failed: false, capped: false }),
      ]);

      const noteRows = uniqueById([...unsigned, ...signedRead.rows, ...filedRead.rows, ...unlinkedRead.rows]);

      // 3. The visits those notes and recordings point at (a documented visit
      //    is not in the first page), the drafts of the unsigned notes, and the
      //    handoff status of the signed ones.
      const known = new Set(visits.map((v) => v.id));
      const contextIds = [
        ...noteRows.map((n) => n.appointment_id),
        ...recordingRowsRaw.map((r) => (r.appointment_id as string | null) ?? null),
      ].filter((id): id is string => Boolean(id) && !known.has(id as string));

      const [contextRead, draftsRead, handoffsRead] = await Promise.all([
        readByIds<FinishDayAppointment>(contextIds, (batch) =>
          supabase
            .from('appointments')
            .select('id, patient_id, patient_name, scheduled_at, status, documenting_note_id')
            .eq('physician_id', owner)
            .in('id', batch)
            .limit(ROW_CEILING),
        ),
        // Only for notes that can still be edited. The text is never read.
        readByIds<FinishDayDraft>(noteRows.filter((n) => UNSIGNED.includes(n.status)).map((n) => n.id), (batch) =>
          supabase
            .from('note_drafts')
            .select('note_id, base_version, updated_at')
            .eq('physician_id', owner)
            .in('note_id', batch)
            .limit(ROW_CEILING),
        ),
        readByIds<FinishDayHandoff>(noteRows.filter((n) => n.status === 'approved').map((n) => n.id), (batch) =>
          supabase
            .from('emr_handoffs')
            .select('note_id, status')
            .eq('physician_id', owner)
            .in('note_id', batch)
            .limit(ROW_CEILING),
        ),
      ]);

      // Recordings carry a patient id and no name, so a recording that never
      // became a note would render as "Patient not identified" — a row nobody
      // can act on, which is worse than not listing it. One bounded query for
      // the names that are missing, not one per row.
      const appointmentRows = uniqueById([...visits, ...contextRead.rows]);
      const namedPatients = new Map<string, string>();
      for (const note of noteRows) {
        if (note.patient_id && note.patient_name) namedPatients.set(note.patient_id, note.patient_name);
      }
      for (const appt of appointmentRows) {
        if (appt.patient_id && appt.patient_name) namedPatients.set(appt.patient_id, appt.patient_name);
      }
      const unnamed = [
        ...new Set(
          recordingRowsRaw
            .map((r) => (r.patient_id as string | null) ?? null)
            .filter((id): id is string => Boolean(id) && !namedPatients.has(id as string)),
        ),
      ];
      const patientsRead = await readByIds<{ id: string; first_name: string; last_name: string }>(unnamed, (batch) =>
        supabase.from('patients').select('id, first_name, last_name').in('id', batch).limit(ROW_CEILING),
      );
      for (const row of patientsRead.rows) {
        namedPatients.set(row.id, `${row.first_name} ${row.last_name}`.trim());
      }

      if (token !== latest.current || owner !== (user?.id ?? null)) return;

      const fullPage = (rows: readonly unknown[]) => rows.length >= size;
      state.push({
        name: 'appointments',
        error: visitsRead.error || contextRead.failed ? 'The schedule could not be read.' : null,
        complete: !visitsRead.error && !fullPage(visits) && !contextRead.failed && !contextRead.capped,
      });
      const notesFailed = unsignedRead.error || signedRead.failed || filedRead.failed || unlinkedRead.failed;
      state.push({
        name: 'notes',
        error: notesFailed ? 'Notes could not be read.' : null,
        complete:
          !notesFailed && !fullPage(unsigned) && !signedRead.capped && !filedRead.capped && !unlinkedRead.capped,
      });
      state.push({
        name: 'drafts',
        error: draftsRead.failed ? 'Autosaved edits could not be read.' : null,
        complete: !draftsRead.failed && !draftsRead.capped,
      });
      state.push({
        name: 'recordings',
        error: recordingsRead.error ? 'Recordings could not be read.' : null,
        complete: !recordingsRead.error && !fullPage(recordingRowsRaw),
      });
      const handoffsFailed = unconfirmedRead.error || handoffsRead.failed;
      state.push({
        name: 'handoffs',
        error: handoffsFailed ? 'The EMR handoff ledger could not be read.' : null,
        complete: !handoffsFailed && !fullPage(unconfirmed) && !handoffsRead.capped,
      });
      state.push({
        name: 'patients',
        error: patientsRead.failed ? 'Patient names could not be read.' : null,
        complete: !patientsRead.failed && !patientsRead.capped,
      });

      setSources(state);

      if (state.some((s) => s.error)) {
        // Nothing is shown rather than a partial list, because a partial list
        // read as a complete one is the failure this screen must not have.
        setEncounters(null);
        setLoading(false);
        return;
      }

      const recordingRows = recordingRowsRaw.map(
        (row): FinishDayRecording => ({
          id: String(row.id),
          patient_id: (row.patient_id as string | null) ?? null,
          patient_name: namedPatients.get(String(row.patient_id ?? '')) ?? null,
          appointment_id: (row.appointment_id as string | null) ?? null,
          segment_count: Array.isArray(row.segment_keys) ? row.segment_keys.length : 0,
          duration_seconds: Number(row.duration_seconds ?? 0),
          status: String(row.status),
          started_at: String(row.started_at),
          updated_at: String(row.updated_at),
          expiry_acknowledged_at: (row.expiry_acknowledged_at as string | null | undefined) ?? null,
        }),
      );

      setEncounters(
        buildFinishDay({
          appointments: appointmentRows,
          notes: noteRows,
          drafts: draftsRead.rows,
          recordings: recordingRows,
          handoffs: handoffsRead.rows,
          day: new Date(dayKey),
        }),
      );
      setLoading(false);
    },
    [dayKey, user],
  );

  useEffect(() => {
    void load(pageSize);
  }, [load, pageSize]);

  const reload = useCallback(() => {
    void load(pageSize);
  }, [load, pageSize]);

  const loadMore = useCallback(() => {
    setPageSize((size) => size + FINISH_DAY_PAGE_SIZE);
  }, []);

  const acknowledgeExpired = useCallback(
    async (recordingIds: string[]) => {
      const owner = user?.id ?? null;
      if (!owner || recordingIds.length === 0) return false;
      // `status = expired` in the filter as well as the constraint: a recording
      // that came back to life between the read and the click is left alone.
      const { error } = await supabase
        .from('encounter_recordings')
        .update({ expiry_acknowledged_at: new Date().toISOString() })
        .eq('physician_id', owner)
        .eq('status', 'expired')
        .in('id', recordingIds);
      if (error) return false;
      void load(pageSize);
      return true;
    },
    [load, pageSize, user],
  );

  const allSourcesRead = sources.length > 0 && sources.every((s) => s.error === null);
  const complete = allSourcesRead && sources.every((s) => s.complete);

  return { encounters, sources, loading, allSourcesRead, complete, pageSize, reload, loadMore, acknowledgeExpired };
}
