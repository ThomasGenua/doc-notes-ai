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

  if (
    v.bloodPressureSystolic !== null
    && (v.bloodPressureSystolic >= 180 || v.bloodPressureSystolic < 80)
  ) {
    warnings.push('Systolic blood pressure is in a critical range.');
  }
  if (
    v.bloodPressureDiastolic !== null
    && (v.bloodPressureDiastolic >= 120 || v.bloodPressureDiastolic < 40)
  ) {
    warnings.push('Diastolic blood pressure is in a critical range.');
  }
  if (v.heartRate !== null && (v.heartRate < 40 || v.heartRate > 150)) {
    warnings.push('Heart rate is in a critical range.');
  }
  if (v.temperature !== null && (v.temperature < 35 || v.temperature >= 40)) {
    warnings.push('Temperature is in a critical range.');
  }
  if (v.oxygenSaturation !== null && v.oxygenSaturation < 90) {
    warnings.push('Oxygen saturation is in a critical range.');
  }
  if (v.respiratoryRate !== null && (v.respiratoryRate < 8 || v.respiratoryRate > 30)) {
    warnings.push('Respiratory rate is in a critical range.');
  }

  return { errors, warnings };
}
