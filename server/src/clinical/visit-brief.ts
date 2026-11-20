import type pg from 'pg';
import { config } from '../config.js';
import {
  compareMedications, compareProblems, compareResults, compareTasks, compareRegimenEvents, type RegimenEvent,
  type ChartChange, type ComparisonWindow, type CoverageNote,
  type LabRow, type PrescriptionRow, type ProblemRow, type TaskRow,
} from './chart-changes.js';
import type { SourceFingerprintEntry } from './brief-freshness.js';
import { reviewedAssessmentAndPlan } from './note-body.js';
import {briefSupplements} from './brief-supplements.js';
import {digest} from './connected/shared.js';

type Executor = Pick<pg.PoolClient, 'query'>;

/**
 * Everything a "what changed since the last visit" brief is made of, read
 * deterministically from the chart.
 *
 * The output is the factual half of the brief and the record of what was read
 * to produce it. Both are stored with the brief, so a cached one can be checked
 * against the chart later, and so the summary a model writes can be audited
 * against the changes it was given.
 *
 * THE LIMITS ARE PART OF THE OUTPUT
 *
 * Every query here is bounded, and a bounded query can cut a list short. A
 * brief that quietly summarised the first fifty of sixty results would read as
 * a complete picture — so each category reports whether it was truncated, and
 * the screen says so. Likewise a category this deployment does not hold (no
 * imported documents, say) is reported as unavailable rather than left out,
 * because an omitted heading reads as an empty one.
 */

export const LIMITS = { problems: 50, prescriptions: 50, regimen: 50, results: 50, tasks: 50, notes: 5 } as const;

export interface PriorEncounter {
  id: string;
  scheduledAt: string;
  /** The note attached to it, when one was written. */
  note: { id: string; assessment: string | null; plan: string | null; version: number | null } | null;
}

export interface VisitBriefData {
  window: ComparisonWindow;
  prior: PriorEncounter | null;
  changes: ChartChange[];
  fingerprint: SourceFingerprintEntry[];
  coverage: CoverageNote[];
}

/**
 * The most recent completed appointment before this one, or a chosen one.
 *
 * "Completed" is the appointment's own status. A scheduled-but-missed visit is
 * not a prior encounter — nothing happened at it — and defaulting to it would
 * compare against a day on which the patient was not seen.
 */
export async function findPriorEncounter(
  tx: Executor,
  patientId: string,
  physicianId: string,
  before: Date,
  chosenId: string | null,
): Promise<PriorEncounter | null> {
  const { rows } = chosenId
    ? await tx.query<{ id: string; scheduled_at: Date }>(
        `SELECT id, scheduled_at FROM public.appointments
          WHERE id = $1 AND patient_id = $2 AND physician_id = $3`,
        [chosenId, patientId, physicianId],
      )
    : await tx.query<{ id: string; scheduled_at: Date }>(
        `SELECT id, scheduled_at FROM public.appointments
          WHERE patient_id = $1 AND physician_id = $2 AND status = 'completed' AND scheduled_at < $3
          ORDER BY scheduled_at DESC, id LIMIT 1`,
        [patientId, physicianId, before],
      );
  const appt = rows[0];
  if (!appt) return null;

  // The note BODY, not the diagnosis / treatment_plan columns: those are the AI
  // draft as it was attached and never follow the clinician's edits, so a plan
  // the clinician changed would reach the brief (and the model) as the old one.
  const { rows: noteRows } = await tx.query<{
    id: string; notes: string | null; sections: unknown; version: number | null;
  }>(
    `SELECT id, notes, sections, version FROM public.patient_notes
      WHERE appointment_id = $1 ORDER BY created_at DESC, id LIMIT 1`,
    [appt.id],
  );
  const note = noteRows[0];

  return {
    id: appt.id,
    scheduledAt: appt.scheduled_at.toISOString(),
    note: note
      ? { id: note.id, ...reviewedAssessmentAndPlan(note.notes, note.sections), version: note.version }
      : null,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether a visit the clinician chose to compare against is one of THIS
 * patient's, under THIS clinician.
 *
 * `findPriorEncounter` already refuses to read another patient's visit, but it
 * refuses by finding nothing — and a brief with no prior encounter says
 * "First visit". A stale picker, or a request made by hand, naming another
 * patient's visit (or none at all) therefore produced a confident, false
 * statement about the patient's history. The route asks this first and answers
 * 400 instead.
 */
export async function isPatientsOwnVisit(
  tx: Executor,
  patientId: string,
  physicianId: string,
  visitId: unknown,
): Promise<boolean> {
  if (typeof visitId !== 'string' || !UUID.test(visitId)) return false;
  const { rows } = await tx.query(
    `SELECT 1 FROM public.appointments WHERE id = $1 AND patient_id = $2 AND physician_id = $3`,
    [visitId, patientId, physicianId],
  );
  return rows.length > 0;
}

export async function buildVisitBrief(
  tx: Executor,
  patientId: string,
  physicianId: string,
  appointmentAt: Date,
  chosenPriorId: string | null,
  now: Date = new Date(),
): Promise<VisitBriefData> {
  const prior = await findPriorEncounter(tx, patientId, physicianId, appointmentAt, chosenPriorId);
  const window: ComparisonWindow = {
    from: prior?.scheduledAt ?? null,
    to: appointmentAt.toISOString(),
    fromEncounterId: prior?.id ?? null,
  };

  // Every list ordered with `id` as the tie-breaker, and read with one row
  // more than the limit so truncation is detected rather than assumed.
  const [problems, prescriptions, results, tasks, regimen] = await Promise.all([
    tx.query<ProblemRow>(
      `SELECT id, problem_name, status, onset_date, resolution_date, created_at, updated_at
         FROM public.patient_problems WHERE patient_id = $1
        ORDER BY created_at DESC, id LIMIT $2`,
      [patientId, LIMITS.problems + 1],
    ),
    tx.query<PrescriptionRow>(
      `SELECT id, medication_name, dosage, frequency, status, created_at, expiration_date,
          (SELECT jsonb_build_object('name',h.new_name,'dose',h.new_dose,'frequency',h.new_frequency)
             FROM private.prescription_regimen_history h WHERE h.prescription_id=r.id AND h.patient_id=r.patient_id
             AND h.physician_id=r.physician_id AND h.origin='initial-record' ORDER BY h.seq LIMIT 1) AS original_regimen
         FROM public.prescriptions r WHERE patient_id = $1
        ORDER BY created_at DESC, id LIMIT $2`,
      [patientId, LIMITS.prescriptions + 1],
    ),
    tx.query<LabRow>(
      `SELECT id, test_name, value, unit, is_abnormal, test_date, created_at
         FROM public.lab_results WHERE patient_id = $1
        ORDER BY test_date DESC NULLS LAST, id LIMIT $2`,
      [patientId, LIMITS.results + 1],
    ),
    tx.query<TaskRow>(
      `SELECT id, title, status, due_date, created_at
         FROM public.tasks WHERE patient_id = $1
          AND NOT EXISTS(SELECT 1 FROM public.document_action_receipts a JOIN public.document_filing_corrections c ON c.document_id=a.document_id WHERE a.task_id=tasks.id)
        ORDER BY created_at DESC, id LIMIT $2`,
      [patientId, LIMITS.tasks + 1],
    ),
    tx.query<RegimenEvent>(
      `SELECT h.id,h.origin,h.old_name,h.new_name,h.old_dose,h.new_dose,h.old_frequency,h.new_frequency,h.recorded_at,
              COALESCE(NULLIF(trim(p.full_name),''),h.recorded_by::text) AS recorder
         FROM private.prescription_regimen_history h JOIN public.prescriptions r ON r.id=h.prescription_id
           AND r.patient_id=h.patient_id AND r.physician_id=h.physician_id
         LEFT JOIN public.profiles p ON p.user_id=h.recorded_by
        WHERE h.patient_id=$1 AND h.physician_id=$2 AND h.origin<>'initial-record' AND ($3::timestamptz IS NULL OR h.recorded_at>$3)
          AND h.recorded_at<=$4 ORDER BY h.recorded_at DESC,h.seq DESC LIMIT $5`,
      [patientId, physicianId, window.from, window.to, LIMITS.regimen + 1],
    ),
  ]);

  const trim = <T>(rows: T[], limit: number) => ({
    rows: rows.slice(0, limit),
    truncated: rows.length > limit,
  });
  const p = trim(problems.rows, LIMITS.problems);
  const rx = trim(prescriptions.rows, LIMITS.prescriptions);
  const lab = trim(results.rows, LIMITS.results);
  const t = trim(tasks.rows, LIMITS.tasks);
  const history = trim(regimen.rows, LIMITS.regimen);

  const changes: ChartChange[] = [
    ...compareProblems(p.rows, window),
    ...compareMedications(rx.rows, window),
    ...compareRegimenEvents(history.rows, window),
    ...compareResults(lab.rows, window),
    ...compareTasks(t.rows, now, config.CLINIC_TIME_ZONE),
  ];

  // What was read, with its version, so the brief can later be checked against
  // the chart. Every row, not only those that produced a change — a row that
  // produced nothing today can produce something once it is edited.
  const fingerprint: SourceFingerprintEntry[] = [
    ...history.rows.map(r => ({ id: r.id, type: 'prescription-history', version: null, recordedAt: r.recorded_at.toISOString() })),
    ...p.rows.map((r) => ({
      id: r.id, type: 'problem-list', version: null,
      recordedAt: (r.updated_at ?? r.created_at).toISOString(),
    })),
    ...rx.rows.map((r) => ({
      id: r.id, type: 'prescription', version: null, recordedAt: r.created_at.toISOString(),
    })),
    ...lab.rows.map((r) => ({
      id: r.id, type: 'lab-result', version: null, recordedAt: r.created_at.toISOString(),
    })),
    ...t.rows.map((r) => ({
      id: r.id, type: 'task', version: null, recordedAt: r.created_at.toISOString(),
    })),
    ...(prior?.note
      ? [{ id: prior.note.id, type: 'clinical-note', version: prior.note.version, recordedAt: prior.scheduledAt }]
      : []),
  ];

  const coverage: CoverageNote[] = [
    { category: 'Problem list', available: true, truncated: p.truncated },
    { category: 'Prescriptions', available: true, truncated: rx.truncated },
    { category: 'Recorded regimen changes', available: true, truncated: history.truncated,
      reason: 'Where no earlier version exists, prior dose unknown. The recorded time is not a treatment start date.' },
    { category: 'Results', available: true, truncated: lab.truncated },
    { category: 'Tasks', available: true, truncated: t.truncated },
    {
      category: 'Previous encounter note',
      available: prior !== null,
      ...(prior === null ? { reason: 'No prior completed encounter is recorded.' } : {}),
    },
  ];

  // Tables without a version/updated_at still need edits to change freshness.
  for(const [type,rows] of [['problem-list',p.rows],['prescription',rx.rows],['lab-result',lab.rows],['task',t.rows]] as const){
    for(const row of rows){const entry=fingerprint.find(f=>f.id===row.id&&f.type===type);if(entry)entry.contentHash=digest(row);}
  }
  const supplements=await briefSupplements(tx,patientId,physicianId,window.from,appointmentAt);
  return { window, prior, changes:[...changes,...supplements.changes], fingerprint:[...fingerprint,...supplements.fingerprint], coverage:[...coverage,...supplements.coverage] };
}
