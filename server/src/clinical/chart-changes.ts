/**
 * What changed between two points in a patient's chart, worked out from the
 * rows rather than asked of a model.
 *
 * The brief this replaces asked a model to read a chart dump and say what
 * mattered. That is the wrong division of labour for the factual half: whether
 * a medication's dose differs between two records is arithmetic on two strings,
 * and a model doing it can get it wrong in a way nobody can see, because the
 * answer looks the same either way. So the comparison is computed here and the
 * model is given the result to summarise, not the chart to interpret.
 *
 * THE ABSENCE RULE
 *
 * The single most dangerous inference available here is that a medication
 * missing from a newer note has been stopped. It has not. It is missing from a
 * note. Notes are written by people in a hurry about the problem in front of
 * them, and a repeat prescription that nobody mentioned this time is the
 * ordinary case, not the exception. Nothing in this module ever reports a stop
 * that is not explicitly recorded as one — `discontinued`, `stopped`, an end
 * date. Absence produces no event at all.
 *
 * The same applies to actions. "Discussed", "recommended" and "offered" are not
 * "done", and a prescription is not evidence that anyone took anything.
 */

export type ChangeKind =
  | 'record-update'
  | 'problem-added'
  | 'problem-status-changed'
  | 'medication-started'
  | 'medication-stopped'
  | 'medication-dose-changed'
  | 'result-new'
  | 'action-outstanding'
  | 'conflict';

/** Where a statement came from, so the brief can attribute it. */
export type SourceType =
  | 'visit-intake'
  | 'referral'
  | 'patient-message'
  | 'clinical-note'
  | 'problem-list'
  | 'prescription'
  | 'prescription-history'
  | 'lab-result'
  | 'task'
  | 'imported-document';

export interface ChangeSource {
  /** The row this came from. Checked against what was actually read. */
  id: string;
  type: SourceType;
  /**
   * When the thing happened clinically — a test date, a prescription date.
   *
   * Deliberately separate from when the row was created or last modified. A
   * result uploaded today can be a test from six weeks ago, and a brief that
   * showed the upload date would tell the clinician it is new when it is not.
   */
  clinicalDate: string | null;
  /** When the row was created in this system. Never presented as the clinical date. */
  recordedAt: string;
  /** Row version where the table carries one. */
  version: number | null;
  /** Verbatim from the row, or the structured value rendered plainly. */
  excerpt: string;
  /** Chart UI only; not sent to the summary provider. */
  recorder?: string;
}

export interface ChartChange {
  kind: ChangeKind;
  /** One line, in the words a clinician would use. Built here, not by a model. */
  summary: string;
  sources: ChangeSource[];
  /**
   * Set when the records disagree and this module will not choose.
   *
   * Two prescriptions active for the same drug at different doses is the
   * common case, and it is usually a chart-keeping artefact rather than a
   * clinical decision — which is exactly why software must not pick one.
   */
  conflict: boolean;
}

export interface ComparisonWindow {
  /** Inclusive lower bound: the previous completed encounter, or null on a first visit. */
  from: string | null;
  to: string;
  /** The encounter the window starts at, when there is one. */
  fromEncounterId: string | null;
}

/** A category the brief looked for, and what it found — including nothing. */
export interface CoverageNote {
  category: string;
  available: boolean;
  /** Why a category is unavailable, in the clinician's terms. */
  reason?: string;
  /** True when a deterministic limit cut the list short. */
  truncated?: boolean;
}

// ---------------------------------------------------------------------------

export interface ProblemRow {
  id: string;
  problem_name: string;
  status: string | null;
  onset_date: DateOnly | null;
  /** Set when a resolution was actually recorded. The only evidence of one. */
  resolution_date: DateOnly | null;
  created_at: Date;
  updated_at: Date | null;
}

/**
 * Mirrors `public.prescriptions`, which is worth reading before trusting the
 * comparison below.
 *
 * There is no start date and no stop date. A prescription carries when the ROW
 * was created and when it EXPIRES, and expiry is not discontinuation — a
 * lapsed repeat is not a decision to stop. There is also no `updated_at`, so a
 * status changed to discontinued cannot be dated at all: the row says it is
 * stopped and says nothing about when. That limit is carried into the brief
 * rather than papered over with the creation date, which would put a
 * confident-looking wrong date in front of a clinician.
 */
export interface PrescriptionRow {
  id: string;
  medication_name: string;
  dosage: string | null;
  frequency: string | null;
  status: string | null;
  /** When the prescription row was written. The only date it reliably has. */
  created_at: Date;
  /** When it lapses. NOT a stop: an expired repeat is not a decision. */
  expiration_date: DateOnly | null;
  original_regimen?: { name: string; dose: string | null; frequency: string | null } | null;
}

export interface RegimenEvent {
  id: string;
  origin: 'chart-entry' | 'prescription-edit';
  old_name: string; new_name: string;
  old_dose: string | null; new_dose: string | null;
  old_frequency: string | null; new_frequency: string | null;
  recorded_at: Date; recorder: string | null;
}

export function compareRegimenEvents(events: readonly RegimenEvent[], window: ComparisonWindow): ChartChange[] {
  const format = (name: string, dose: string | null, frequency: string | null) =>
    [name, dose || 'dose unknown', frequency || 'frequency unknown'].join(' · ');
  return events.filter(e => inWindow(window, e.recorded_at) && e.recorded_at.getTime() <= Date.parse(window.to)).map(e => {
    const before = format(e.old_name, e.old_dose, e.old_frequency);
    const after = format(e.new_name, e.new_dose, e.new_frequency);
    const label = e.origin === 'chart-entry' ? 'Charted regimen' : 'Prescription record edited';
    return { kind: 'medication-dose-changed', summary: `${label}: ${before} → ${after}`, conflict: false,
      sources: [{ id: e.id, type: 'prescription-history', clinicalDate: null, recordedAt: e.recorded_at.toISOString(),
        version: null, recorder: e.recorder ?? 'Recorder not available', excerpt: `Previously recorded: ${before}\nNewly recorded: ${after}` }] };
  });
}

export interface LabRow {
  id: string;
  test_name: string;
  value: string | null;
  unit: string | null;
  is_abnormal: boolean | null;
  test_date: DateOnly | null;
  created_at: Date;
}

export interface TaskRow {
  id: string;
  title: string;
  status: string | null;
  due_date: DateOnly | null;
  created_at: Date;
}

/**
 * A DATE column. The driver returns it as 'YYYY-MM-DD' (see db.ts), so it is
 * a calendar day, not an instant. Tests and older callers may still pass a Date.
 */
export type DateOnly = string | Date;

const iso = (value: Date | string | null | undefined): string | null =>
  value ? new Date(value).toISOString() : null;

/** The calendar day of a DATE value, as 'YYYY-MM-DD'. */
const calendarDay = (value: DateOnly): string =>
  typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);

/** Today's calendar day at the clinic, as 'YYYY-MM-DD'. */
const clinicDay = (now: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** Inside the window when it was recorded after `from`. Null `from` means everything. */
function inWindow(window: ComparisonWindow, when: Date | string | null): boolean {
  if (!when) return false;
  if (!window.from) return true;
  return new Date(when).getTime() > new Date(window.from).getTime();
}

/**
 * Problems added, and status changes that a row actually records.
 *
 * A problem whose status differs from `active` is reported as that status. A
 * problem that simply stopped appearing anywhere is not reported at all — there
 * is no row saying it resolved, so there is nothing to say.
 */
export function compareProblems(rows: readonly ProblemRow[], window: ComparisonWindow): ChartChange[] {
  const changes: ChartChange[] = [];

  for (const row of rows) {
    const source: ChangeSource = {
      id: row.id,
      type: 'problem-list',
      clinicalDate: iso(row.onset_date),
      recordedAt: iso(row.created_at)!,
      version: null,
      excerpt: [row.problem_name, row.status ? `status: ${row.status}` : null]
        .filter(Boolean)
        .join(' — '),
    };

    if (inWindow(window, row.created_at)) {
      changes.push({
        kind: 'problem-added',
        summary: `${row.problem_name} added to the problem list`,
        sources: [source],
        conflict: false,
      });
      continue;
    }

    // A resolution the record actually dates. `resolution_date` is the only
    // evidence that a problem ended, and using it rather than `updated_at`
    // means an ordinary edit to the row — a typo fix, a severity change — is
    // not read as something happening to the patient.
    if (row.resolution_date && inWindow(window, row.resolution_date)) {
      changes.push({
        kind: 'problem-status-changed',
        summary: `${row.problem_name} recorded as ${row.status ?? 'resolved'} on ${
          calendarDay(row.resolution_date)
        }`,
        sources: [{ ...source, clinicalDate: iso(row.resolution_date) }],
        conflict: false,
      });
    }
  }

  return changes;
}

/**
 * Medication starts, explicit stops and dose changes.
 *
 * Never an inferred stop. See the note at the top of this file — the absence of
 * a drug from a newer record is not a discontinuation, and treating it as one
 * would put "stopped" in front of a clinician about a medicine the patient is
 * still taking.
 */
export function compareMedications(
  rows: readonly PrescriptionRow[],
  window: ComparisonWindow,
): ChartChange[] {
  const changes: ChartChange[] = [];

  const asSource = (row: PrescriptionRow): ChangeSource => ({
    id: row.id,
    type: 'prescription',
    // The table has no prescribing date distinct from the row's creation, so
    // there is no clinical date to offer. Null rather than the creation date:
    // presenting a bookkeeping timestamp as a clinical one is the confusion
    // this field exists to prevent.
    clinicalDate: null,
    recordedAt: iso(row.created_at)!,
    version: null,
    excerpt: [row.medication_name, row.dosage, row.frequency, row.status ? `(${row.status})` : null]
      .filter(Boolean)
      .join(' '),
  });

  const STOPPED = new Set(['discontinued', 'stopped', 'cancelled']);

  for (const row of rows) {
    const status = (row.status ?? '').toLowerCase();

    if (STOPPED.has(status)) {
      // Reported whenever the row says stopped, without a window test: the
      // table carries no date for the status change, so there is nothing to
      // compare a window against. Saying so is better than guessing from
      // created_at, which would date the stop to the prescribing.
      changes.push({
        kind: 'medication-stopped',
        // "recorded as" rather than "stopped": the row says so, which is not
        // the same as knowing the patient stopped taking it.
        summary: `${row.medication_name} recorded as ${row.status} (the record does not say when)`,
        sources: [asSource(row)],
        conflict: false,
      });
      continue;
    }

    if (inWindow(window, row.created_at)) {
      // Do not present the latest edited dose as the dose originally written.
      const original = row.original_regimen ? { ...row, medication_name: row.original_regimen.name,
        dosage: row.original_regimen.dose, frequency: row.original_regimen.frequency } : row;
      changes.push({
        kind: 'medication-started',
        summary: row.original_regimen===null
          ? `Prescription on file (currently listed as ${row.medication_name}; prior dose unknown)`
          : `${original.medication_name}${original.dosage ? ` ${original.dosage}` : ''} prescribed`,
        sources: [row.original_regimen===null ? {...asSource(row),excerpt:`Current record: ${asSource(row).excerpt}; prior dose unknown`} : asSource(original)],
        conflict: false,
      });
    }
  }

  // Two live prescriptions for one drug at different doses. Usually a
  // chart-keeping artefact, which is why it is shown rather than resolved.
  const live = rows.filter((r) => !STOPPED.has((r.status ?? '').toLowerCase()));
  const byDrug = new Map<string, PrescriptionRow[]>();
  for (const row of live) {
    const key = row.medication_name.trim().toLowerCase();
    byDrug.set(key, [...(byDrug.get(key) ?? []), row]);
  }

  for (const [, group] of byDrug) {
    const doses = new Set(group.map((r) => (r.dosage ?? '').trim().toLowerCase()).filter(Boolean));
    if (group.length > 1 && doses.size > 1) {
      changes.push({
        kind: 'conflict',
        summary: `${group[0]!.medication_name} appears at more than one dose with no stop recorded`,
        sources: group.map(asSource),
        conflict: true,
      });
    }
  }

  return changes;
}

/**
 * Results whose TEST date falls in the window, not their upload date.
 *
 * A result uploaded today from a test six weeks ago is not new information
 * about this period, and presenting it as new would misdate the clinical
 * picture. Both dates are carried so the brief can show the distinction.
 */
export function compareResults(rows: readonly LabRow[], window: ComparisonWindow): ChartChange[] {
  return rows
    .filter((row) => inWindow(window, row.test_date ?? row.created_at))
    .map((row) => ({
      kind: 'result-new' as const,
      summary: `${row.test_name}: ${row.value ?? 'result recorded'}${row.unit ? ` ${row.unit}` : ''}${
        row.is_abnormal ? ' (flagged abnormal)' : ''
      }`,
      sources: [
        {
          id: row.id,
          type: 'lab-result' as const,
          clinicalDate: iso(row.test_date),
          recordedAt: iso(row.created_at)!,
          version: null,
          excerpt: `${row.test_name} ${row.value ?? ''} ${row.unit ?? ''}`.trim(),
        },
      ],
      conflict: false,
    }));
}

/**
 * Outstanding actions, only where a task row actually says so.
 *
 * Overdue is claimed only against a real due date. A task with none is
 * outstanding, not late, and calling it late would invent an obligation the
 * record does not carry.
 */
export function compareTasks(rows: readonly TaskRow[], now: Date, timeZone = 'America/Toronto'): ChartChange[] {
  const DONE = new Set(['completed', 'done', 'cancelled']);

  return rows
    .filter((row) => !DONE.has((row.status ?? '').toLowerCase()))
    .map((row) => {
      // Days, not instants: a task due today is not late until the clinic's day is over.
      const overdue = row.due_date ? calendarDay(row.due_date) < clinicDay(now, timeZone) : false;
      return {
        kind: 'action-outstanding' as const,
        summary: row.due_date
          ? `${row.title} — due ${calendarDay(row.due_date)}${overdue ? ', overdue' : ''}`
          : `${row.title} — no due date recorded, completion not documented`,
        sources: [
          {
            id: row.id,
            type: 'task' as const,
            clinicalDate: iso(row.due_date),
            recordedAt: iso(row.created_at)!,
            version: null,
            excerpt: `${row.title}${row.status ? ` (${row.status})` : ''}`,
          },
        ],
        conflict: false,
      };
    });
}
