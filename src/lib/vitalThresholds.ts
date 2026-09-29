/**
 * One set of vital-sign thresholds, used by the entry form, the list, the
 * trends and the clinical alerts.
 *
 * There used to be three, and they disagreed. The form warned at the ranges
 * the database CHECK requires an acknowledgement for; the list flagged four
 * things by different cut-offs; and the alert generator raised a critical
 * alert only for SpO2 below 90 and called everything else a warning. A systolic
 * of 190 or a heart rate of 32 was "critical" on the form, a bare "High BP" on
 * the list and no alert at all on the dashboard.
 *
 * CRITICAL ranges are pinned to the database: vitals_critical_warning_acknowledged_check
 * (supabase/migrations/20260824141000_clinic-day-safety.sql) refuses a row
 * outside them unless the clinician acknowledged it. vitalThresholds.test.ts
 * reads that constraint and fails if the two drift.
 *
 * WARNING ranges are the usual adult reference limits for "outside normal" and
 * are a clinical decision, not a technical one: they are listed in one place so
 * they can be signed off and changed here alone.
 *
 * These are adult limits. No age adjustment is made (a newborn's heart rate is
 * not an adult's), which is why a flag reads as "outside the usual adult
 * range" and is a prompt to look, not a diagnosis.
 */

export type VitalKey =
  | 'systolic'
  | 'diastolic'
  | 'heartRate'
  | 'temperature'
  | 'oxygenSaturation'
  | 'respiratoryRate';

export type VitalSeverity = 'normal' | 'warning' | 'critical';
export type VitalDirection = 'low' | 'high';

/** A limit. `inclusive` means the value itself is outside the range ("at or above 180" vs "above 150"). */
export interface Cut {
  value: number;
  inclusive: boolean;
}

export interface VitalRange {
  /** Below this is low. */
  low?: Cut;
  /** Above this is high. */
  high?: Cut;
}

export const VITAL_KEYS: readonly VitalKey[] = [
  'systolic',
  'diastolic',
  'heartRate',
  'temperature',
  'oxygenSaturation',
  'respiratoryRate',
];

/** The vitals table column each reading is stored in. */
export const VITAL_COLUMNS: Record<VitalKey, string> = {
  systolic: 'blood_pressure_systolic',
  diastolic: 'blood_pressure_diastolic',
  heartRate: 'heart_rate',
  temperature: 'temperature',
  oxygenSaturation: 'oxygen_saturation',
  respiratoryRate: 'respiratory_rate',
};

/** Outside these, the form requires an acknowledgement and the alert is critical. Mirrors the database CHECK. */
export const CRITICAL_RANGES: Record<VitalKey, VitalRange> = {
  systolic: { low: { value: 80, inclusive: false }, high: { value: 180, inclusive: true } },
  diastolic: { low: { value: 40, inclusive: false }, high: { value: 120, inclusive: true } },
  heartRate: { low: { value: 40, inclusive: false }, high: { value: 150, inclusive: false } },
  temperature: { low: { value: 35, inclusive: false }, high: { value: 40, inclusive: true } },
  oxygenSaturation: { low: { value: 90, inclusive: false } },
  respiratoryRate: { low: { value: 8, inclusive: false }, high: { value: 30, inclusive: false } },
};

/**
 * Outside these, a reading is flagged and raises a warning. FOR CLINICAL SIGN-OFF.
 *
 *   systolic            140 or higher, or below 90 mmHg
 *   diastolic           90 or higher, or below 60 mmHg
 *   heart rate          above 100, or below 60 bpm
 *   temperature         38.0 or higher, or below 36.0 °C
 *   oxygen saturation   below 95 %
 *   respiratory rate    above 20, or below 12 per minute
 */
export const WARNING_RANGES: Record<VitalKey, VitalRange> = {
  systolic: { low: { value: 90, inclusive: false }, high: { value: 140, inclusive: true } },
  diastolic: { low: { value: 60, inclusive: false }, high: { value: 90, inclusive: true } },
  heartRate: { low: { value: 60, inclusive: false }, high: { value: 100, inclusive: false } },
  temperature: { low: { value: 36, inclusive: false }, high: { value: 38, inclusive: true } },
  oxygenSaturation: { low: { value: 95, inclusive: false } },
  respiratoryRate: { low: { value: 12, inclusive: false }, high: { value: 20, inclusive: false } },
};

/** A reading; a missing or unmeasured value is null or undefined. */
export type VitalReading = Partial<Record<VitalKey, number | null>>;

function isLow(value: number, cut: Cut | undefined): boolean {
  return cut !== undefined && (cut.inclusive ? value <= cut.value : value < cut.value);
}

function isHigh(value: number, cut: Cut | undefined): boolean {
  return cut !== undefined && (cut.inclusive ? value >= cut.value : value > cut.value);
}

function directionIn(value: number, range: VitalRange): VitalDirection | null {
  if (isLow(value, range.low)) return 'low';
  if (isHigh(value, range.high)) return 'high';
  return null;
}

export interface VitalConcern {
  key: VitalKey;
  value: number;
  severity: Exclude<VitalSeverity, 'normal'>;
  direction: VitalDirection;
}

/** How one value stands. A value that is missing, or not a number, is normal: there is nothing to flag. */
export function assessVital(key: VitalKey, value: number | null | undefined): VitalConcern | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const critical = directionIn(value, CRITICAL_RANGES[key]);
  if (critical) return { key, value, severity: 'critical', direction: critical };
  const warning = directionIn(value, WARNING_RANGES[key]);
  if (warning) return { key, value, severity: 'warning', direction: warning };
  return null;
}

export interface VitalAssessment {
  severity: VitalSeverity;
  /** Critical first, then warnings, each group in a fixed order. */
  concerns: VitalConcern[];
}

export function assessVitals(reading: VitalReading): VitalAssessment {
  const concerns: VitalConcern[] = [];
  for (const key of VITAL_KEYS) {
    const concern = assessVital(key, reading[key]);
    if (concern) concerns.push(concern);
  }
  concerns.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1));
  const severity: VitalSeverity = concerns.some((c) => c.severity === 'critical')
    ? 'critical'
    : concerns.length > 0
      ? 'warning'
      : 'normal';
  return { severity, concerns };
}

/** The reading as a row from the vitals table. */
export interface VitalRow {
  blood_pressure_systolic?: number | null;
  blood_pressure_diastolic?: number | null;
  heart_rate?: number | null;
  temperature?: number | string | null;
  oxygen_saturation?: number | null;
  respiratory_rate?: number | null;
}

export function readingFromRow(row: VitalRow): VitalReading {
  const num = (v: number | string | null | undefined) => (v === null || v === undefined || v === '' ? null : Number(v));
  return {
    systolic: num(row.blood_pressure_systolic),
    diastolic: num(row.blood_pressure_diastolic),
    heartRate: num(row.heart_rate),
    temperature: num(row.temperature),
    oxygenSaturation: num(row.oxygen_saturation),
    respiratoryRate: num(row.respiratory_rate),
  };
}

/** The reading as the app's Vitals shape. */
export function readingFromVitals(v: {
  bloodPressureSystolic?: number | null;
  bloodPressureDiastolic?: number | null;
  heartRate?: number | null;
  temperature?: number | null;
  oxygenSaturation?: number | null;
  respiratoryRate?: number | null;
}): VitalReading {
  return {
    systolic: v.bloodPressureSystolic ?? null,
    diastolic: v.bloodPressureDiastolic ?? null,
    heartRate: v.heartRate ?? null,
    temperature: v.temperature ?? null,
    oxygenSaturation: v.oxygenSaturation ?? null,
    respiratoryRate: v.respiratoryRate ?? null,
  };
}

const op = (cut: Cut, side: 'low' | 'high') => (side === 'low' ? (cut.inclusive ? '<=' : '<') : cut.inclusive ? '>=' : '>');

/**
 * The comparisons that put a column out of a range, as [column, operator,
 * value]. The same list drives the PostgREST filter that finds candidate
 * readings and the test that holds the critical ranges to the database.
 */
export function outOfRangeComparisons(ranges: Record<VitalKey, VitalRange>): Array<[string, string, number]> {
  const out: Array<[string, string, number]> = [];
  for (const key of VITAL_KEYS) {
    const { low, high } = ranges[key];
    if (low) out.push([VITAL_COLUMNS[key], op(low, 'low'), low.value]);
    if (high) out.push([VITAL_COLUMNS[key], op(high, 'high'), high.value]);
  }
  return out;
}

const POSTGREST_OPERATOR: Record<string, string> = { '<': 'lt', '<=': 'lte', '>': 'gt', '>=': 'gte' };

/** `col.gte.140,col.lt.90,...` for `.or()`: every reading outside a warning range (which includes every critical one). */
export function abnormalReadingFilter(): string {
  return outOfRangeComparisons(WARNING_RANGES)
    .map(([column, operator, value]) => `${column}.${POSTGREST_OPERATOR[operator]}.${value}`)
    .join(',');
}
