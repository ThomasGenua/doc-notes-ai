import { differenceInDays, differenceInYears, subYears } from 'date-fns';
import { supabase } from '@/integrations/supabase/client';

/**
 * Care gap analysis, over the physician's real patients.
 *
 * This was inline in `CareGapsWidget`, which computed it from the chart, while
 * `CareGapOutreachView` — the screen that actually contacts people — worked off
 * a hardcoded list of nine invented patients with invented overdue screenings.
 * That was wrong in both directions: it named patients who do not exist as
 * overdue for a mammogram, and it hid every patient who really is.
 *
 * One implementation now, so the screen that decides who to contact and the
 * widget that reports the backlog cannot disagree. The rules are unchanged from
 * the widget's — this is a move, not a revision of anyone's clinical logic.
 */

export type GapPriority = 'low' | 'medium' | 'high';

/** The measures this actually computes. There are deliberately no others. */
export const CARE_GAP_MEASURES = [
  { id: 'flu', label: 'Annual flu vaccine', basis: 'no flu immunization recorded in the last 365 days' },
  { id: 'covid', label: 'COVID-19 booster', basis: 'no COVID immunization recorded in the last 365 days' },
  { id: 'wellness', label: 'Annual wellness visit (40+)', basis: 'no completed annual physical in the last year' },
  { id: 'bp', label: 'Blood pressure check (40+)', basis: 'no systolic reading recorded in the last 180 days' },
] as const;

export type CareGapMeasure = (typeof CARE_GAP_MEASURES)[number]['id'];

export interface CareGap {
  id: string;
  patientId: string;
  patientName: string;
  measure: CareGapMeasure;
  /** Grouping used by the widget's icons. */
  gapType: 'immunization' | 'wellness' | 'screening';
  description: string;
  priority: GapPriority;
  status: 'open';
}

export interface CareGapInput {
  patients: Array<{ id: string; first_name: string; last_name: string; date_of_birth: string | null }>;
  immunizations: Array<{ patient_id: string; vaccine_name: string; administered_date: string }>;
  vitals: Array<{ patient_id: string; blood_pressure_systolic: number | null; recorded_at: string }>;
  /** Completed annual physicals within the last year. */
  annualPhysicals: Array<{ patient_id: string }>;
  /** Injected so the result is deterministic in tests. */
  now?: Date;
}

const PRIORITY_ORDER: Record<GapPriority, number> = { high: 0, medium: 1, low: 2 };

function hasRecentVaccine(
  immunizations: CareGapInput['immunizations'],
  patientId: string,
  needle: string,
  now: Date,
): boolean {
  return immunizations.some(
    (i) =>
      i.patient_id === patientId &&
      i.vaccine_name?.toLowerCase().includes(needle) &&
      differenceInDays(now, new Date(i.administered_date)) < 365,
  );
}

export function analyzeCareGaps(input: CareGapInput): CareGap[] {
  const now = input.now ?? new Date();
  const gaps: CareGap[] = [];

  for (const patient of input.patients) {
    const patientName = `${patient.first_name} ${patient.last_name}`;
    const age = patient.date_of_birth ? differenceInYears(now, new Date(patient.date_of_birth)) : null;

    if (!hasRecentVaccine(input.immunizations, patient.id, 'flu', now)) {
      gaps.push({
        id: `flu-${patient.id}`,
        patientId: patient.id,
        patientName,
        measure: 'flu',
        gapType: 'immunization',
        description: 'Annual flu vaccine due',
        priority: 'medium',
        status: 'open',
      });
    }

    if (!hasRecentVaccine(input.immunizations, patient.id, 'covid', now)) {
      gaps.push({
        id: `covid-${patient.id}`,
        patientId: patient.id,
        patientName,
        measure: 'covid',
        gapType: 'immunization',
        description: 'COVID-19 booster recommended',
        priority: age !== null && age >= 65 ? 'high' : 'low',
        status: 'open',
      });
    }

    if (age !== null && age >= 40) {
      if (!input.annualPhysicals.some((a) => a.patient_id === patient.id)) {
        gaps.push({
          id: `wellness-${patient.id}`,
          patientId: patient.id,
          patientName,
          measure: 'wellness',
          gapType: 'wellness',
          description: 'Annual wellness visit due',
          priority: age >= 65 ? 'high' : 'medium',
          status: 'open',
        });
      }

      const hasRecentBP = input.vitals.some(
        (v) =>
          v.patient_id === patient.id &&
          v.blood_pressure_systolic != null &&
          differenceInDays(now, new Date(v.recorded_at)) < 180,
      );
      if (!hasRecentBP) {
        gaps.push({
          id: `bp-${patient.id}`,
          patientId: patient.id,
          patientName,
          measure: 'bp',
          gapType: 'screening',
          description: 'Blood pressure check overdue',
          priority: 'medium',
          status: 'open',
        });
      }
    }
  }

  return gaps.sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]);
}

/**
 * The set of patients who can actually be reached by a portal message.
 *
 * Writing a `portal_messages` row for a patient with no active portal account
 * produces a record nobody will ever read. The outreach screen has to be able
 * to say which of those it is, rather than counting both as contacted.
 */
export async function fetchPortalReachablePatientIds(
  patientIds: string[],
): Promise<{ reachable: Set<string>; error: Error | null }> {
  if (patientIds.length === 0) return { reachable: new Set(), error: null };

  const { data, error } = await supabase
    .from('patient_portal_accounts')
    .select('patient_id')
    .in('patient_id', patientIds)
    .eq('is_active', true);

  if (error) return { reachable: new Set(), error: new Error(error.message) };
  return { reachable: new Set((data ?? []).map((r) => r.patient_id)), error: null };
}

export async function fetchCareGaps(physicianId: string): Promise<{ gaps: CareGap[]; error: Error | null }> {
  const now = new Date();
  const [patientsRes, immunizationsRes, vitalsRes, appointmentsRes] = await Promise.all([
    supabase
      .from('patients')
      .select('id, first_name, last_name, date_of_birth')
      .eq('physician_id', physicianId),
    supabase
      .from('immunizations')
      .select('patient_id, vaccine_name, administered_date')
      .eq('physician_id', physicianId)
      .gte('administered_date', subYears(now, 2).toISOString()),
    supabase
      .from('vitals')
      .select('patient_id, blood_pressure_systolic, recorded_at')
      .eq('physician_id', physicianId)
      .gte('recorded_at', subYears(now, 1).toISOString()),
    supabase
      .from('appointments')
      .select('patient_id')
      .eq('physician_id', physicianId)
      .eq('appointment_type', 'annual-physical')
      .eq('status', 'completed')
      .gte('scheduled_at', subYears(now, 1).toISOString()),
  ]);

  // A partial read produces gaps that are wrong in the dangerous direction: a
  // missing immunizations query makes every patient look overdue for a flu
  // shot. Better to report nothing than a list built from half the chart.
  const failure = patientsRes.error ?? immunizationsRes.error ?? vitalsRes.error ?? appointmentsRes.error;
  if (failure) return { gaps: [], error: new Error(failure.message) };

  return {
    gaps: analyzeCareGaps({
      patients: patientsRes.data ?? [],
      immunizations: immunizationsRes.data ?? [],
      vitals: vitalsRes.data ?? [],
      annualPhysicals: appointmentsRes.data ?? [],
      now,
    }),
    error: null,
  };
}

/**
 * Fills `{{patient.firstName}}` / `{{measure}}` in an outreach template.
 *
 * Unreplaced placeholders are the failure worth catching: a message reading
 * "you're due for {{measure}}" going out to a patient is both confusing and
 * obviously machine-generated, so the caller checks `unresolved` before it
 * sends anything.
 */
export function renderOutreachMessage(
  template: string,
  vars: { firstName: string; measure: string },
): { text: string; unresolved: string[] } {
  const text = template
    .replace(/\{\{\s*patient\.firstName\s*\}\}/g, vars.firstName)
    .replace(/\{\{\s*measure\s*\}\}/g, vars.measure);
  return { text, unresolved: [...text.matchAll(/\{\{([^}]*)\}\}/g)].map((m) => m[1].trim()) };
}
