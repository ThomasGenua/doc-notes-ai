import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { clinicDayRange } from '@/lib/clinicTime';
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
 * Reading everything the finish-my-day screen needs, in five queries.
 *
 * FIVE, NOT ONE PER ENCOUNTER
 *
 * The obvious shape — list the visits, then for each one ask whether it has a
 * note, a draft, a recording, a handoff — is four round trips per row on a
 * screen a clinician opens when they are already tired. Everything is fetched
 * in whole sets and joined in memory by the keys the rows already carry.
 *
 * STATUS, NOT AGE
 *
 * The predecessor read notes from the last 30 days. An unsigned note from
 * three months ago is the one most likely to have been forgotten, and it was
 * the one guaranteed to be invisible. The unsigned and draft queries are
 * filtered on status with no lower date bound; what bounds them is a page
 * size, and running out of page is REPORTED rather than absorbed.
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
 */

export const FINISH_DAY_PAGE_SIZE = 100;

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
      const state: FinishDaySourceState[] = [];
      const mark = (name: FinishDaySourceName, error: string | null, rows: number) =>
        state.push({ name, error, complete: error === null && rows < size });

      // A visit that happened, ordered newest first and bounded by the page.
      // No lower bound: an undocumented visit from last month is exactly what
      // this screen is for, and a date window is how it was being lost.
      const appointments = await supabase
        .from('appointments')
        .select('id, patient_id, patient_name, scheduled_at, status')
        .eq('physician_id', owner)
        .in('status', VISIT_HAPPENED)
        .lt('scheduled_at', end.toISOString())
        .order('scheduled_at', { ascending: false })
        .limit(size);
      mark('appointments', appointments.error ? 'The schedule could not be read.' : null, (appointments.data ?? []).length);

      // Unsigned notes and signed-but-unconfirmed ones are both wanted, and
      // both are status questions. Fetched in one query over the union so the
      // page bound applies to the whole set rather than to each half.
      const notes = await supabase
        .from('patient_notes')
        .select('id, patient_id, patient_name, appointment_id, status, created_at, updated_at, version')
        .eq('physician_id', owner)
        .in('status', [...UNSIGNED, 'approved', 'rejected'])
        .lt('created_at', end.toISOString())
        .order('created_at', { ascending: false })
        .limit(size);
      mark('notes', notes.error ? 'Notes could not be read.' : null, (notes.data ?? []).length);

      const drafts = await supabase
        .from('note_drafts')
        .select('note_id, base_version, updated_at')
        .eq('physician_id', owner)
        .order('updated_at', { ascending: false })
        .limit(size);
      mark('drafts', drafts.error ? 'Autosaved edits could not be read.' : null, (drafts.data ?? []).length);

      const recordings = await supabase
        .from('encounter_recordings')
        .select('id, patient_id, appointment_id, segment_keys, duration_seconds, status, started_at, updated_at')
        .eq('physician_id', owner)
        .in('status', OPEN_RECORDING_STATUSES)
        .order('updated_at', { ascending: false })
        .limit(size);
      mark('recordings', recordings.error ? 'Recordings could not be read.' : null, (recordings.data ?? []).length);

      const noteRows = (notes.data ?? []) as unknown as FinishDayNote[];
      let handoffRows: FinishDayHandoff[] = [];
      let handoffError: string | null = null;

      // Skipping the query on an empty list is not an optimisation: an empty
      // `in` is a question with no answer, and its result would be
      // indistinguishable from "no handoff confirmed".
      if (noteRows.length > 0) {
        const handoffs = await supabase
          .from('emr_handoffs')
          .select('note_id, status')
          .eq('physician_id', owner)
          .in('note_id', noteRows.map((n) => n.id));
        handoffError = handoffs.error ? 'The EMR handoff ledger could not be read.' : null;
        handoffRows = (handoffs.data ?? []) as FinishDayHandoff[];
      }
      // Bounded by the notes it was asked about, so it cannot be short of its
      // own page — completeness here follows the notes query.
      state.push({ name: 'handoffs', error: handoffError, complete: handoffError === null });

      // Recordings carry a patient id and no name, so a recording that never
      // became a note would render as "Patient not identified" — a row nobody
      // can act on, which is worse than not listing it. One bounded query for
      // the names that are missing, not one per row.
      const recordingRowsRaw = (recordings.data ?? []) as Array<Record<string, unknown>>;
      const namedPatients = new Map<string, string>();
      for (const note of noteRows) {
        if (note.patient_id && note.patient_name) namedPatients.set(note.patient_id, note.patient_name);
      }
      for (const appt of (appointments.data ?? []) as FinishDayAppointment[]) {
        if (appt.patient_id && appt.patient_name) namedPatients.set(appt.patient_id, appt.patient_name);
      }
      const unnamed = [
        ...new Set(
          recordingRowsRaw
            .map((r) => (r.patient_id as string | null) ?? null)
            .filter((id): id is string => Boolean(id) && !namedPatients.has(id)),
        ),
      ];
      let patientsError: string | null = null;
      if (unnamed.length > 0) {
        const patients = await supabase
          .from('patients')
          .select('id, first_name, last_name')
          .in('id', unnamed);
        patientsError = patients.error ? 'Patient names could not be read.' : null;
        for (const row of (patients.data ?? []) as Array<{ id: string; first_name: string; last_name: string }>) {
          namedPatients.set(row.id, `${row.first_name} ${row.last_name}`.trim());
        }
      }
      state.push({ name: 'patients', error: patientsError, complete: patientsError === null });

      if (token !== latest.current || owner !== (user?.id ?? null)) return;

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
        }),
      );

      setEncounters(
        buildFinishDay({
          appointments: (appointments.data ?? []) as FinishDayAppointment[],
          notes: noteRows,
          drafts: (drafts.data ?? []) as FinishDayDraft[],
          recordings: recordingRows,
          handoffs: handoffRows,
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

  const allSourcesRead = sources.length > 0 && sources.every((s) => s.error === null);
  const complete = allSourcesRead && sources.every((s) => s.complete);

  return { encounters, sources, loading, allSourcesRead, complete, pageSize, reload, loadMore };
}
