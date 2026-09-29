import { assessVitals, type VitalConcern, type VitalKey, type VitalReading } from './vitalThresholds';

export interface VitalValues {
  bloodPressureSystolic: number | null;
  bloodPressureDiastolic: number | null;
  heartRate: number | null;
  temperature: number | null;
  weight: number | null;
  height: number | null;
  oxygenSaturation: number | null;
  respiratoryRate: number | null;
}

export interface VitalsValidation {
  errors: string[];
  warnings: string[];
  /** The values behind `warnings`, so the form can word them in the current language. */
  critical: VitalConcern[];
}

const CRITICAL_WARNING: Record<VitalKey, string> = {
  systolic: 'Systolic blood pressure is in a critical range.',
  diastolic: 'Diastolic blood pressure is in a critical range.',
  heartRate: 'Heart rate is in a critical range.',
  temperature: 'Temperature is in a critical range.',
  oxygenSaturation: 'Oxygen saturation is in a critical range.',
  respiratoryRate: 'Respiratory rate is in a critical range.',
};

function readingFromValues(v: VitalValues): VitalReading {
  return {
    systolic: v.bloodPressureSystolic,
    diastolic: v.bloodPressureDiastolic,
    heartRate: v.heartRate,
    temperature: v.temperature,
    oxygenSaturation: v.oxygenSaturation,
    respiratoryRate: v.respiratoryRate,
  };
}

function outside(value: number | null, min: number, max: number): boolean {
  return value !== null && (value < min || value > max);
}

/**
 * Hard limits reject values that cannot plausibly be the stated measurement
 * and almost certainly represent a unit or typing mistake. Warning limits are
 * clinically concerning but possible; they require acknowledgement rather
 * than blocking documentation of the finding.
 */
export function validateVitals(v: VitalValues): VitalsValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const measured = Object.values(v).filter((value) => value !== null);

  if (measured.length === 0) errors.push('Enter at least one measurement.');

  const hasSystolic = v.bloodPressureSystolic !== null;
  const hasDiastolic = v.bloodPressureDiastolic !== null;
  if (hasSystolic !== hasDiastolic) {
    errors.push('Blood pressure requires both systolic and diastolic values.');
  }
  if (outside(v.bloodPressureSystolic, 40, 300)) {
    errors.push('Systolic blood pressure must be between 40 and 300 mmHg.');
  }
  if (outside(v.bloodPressureDiastolic, 20, 200)) {
    errors.push('Diastolic blood pressure must be between 20 and 200 mmHg.');
  }
  if (
    v.bloodPressureSystolic !== null
    && v.bloodPressureDiastolic !== null
    && v.bloodPressureSystolic <= v.bloodPressureDiastolic
  ) {
    errors.push('Systolic blood pressure must be greater than diastolic.');
  }
  if (outside(v.heartRate, 20, 250)) errors.push('Heart rate must be between 20 and 250 bpm.');
  if (outside(v.temperature, 25, 45)) errors.push('Temperature must be between 25 and 45 °C.');
  if (outside(v.weight, 0.5, 500)) errors.push('Weight must be between 0.5 and 500 kg.');
  if (outside(v.height, 20, 250)) errors.push('Height must be between 20 and 250 cm.');
  if (outside(v.oxygenSaturation, 50, 100)) {
    errors.push('Oxygen saturation must be between 50 and 100%.');
  }
  if (outside(v.respiratoryRate, 4, 80)) {
    errors.push('Respiratory rate must be between 4 and 80/min.');
  }

  // The critical ranges are the database's own (vitalThresholds.ts): outside
  // them the CHECK on vitals refuses the row unless it is acknowledged, so the
  // form asks here first with the same numbers.
  const critical = assessVitals(readingFromValues(v)).concerns.filter((c) => c.severity === 'critical');
  for (const concern of critical) warnings.push(CRITICAL_WARNING[concern.key]);

  return { errors, warnings, critical };
}
