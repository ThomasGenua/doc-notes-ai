import { describe, expect, it } from 'vitest';
import { validateVitals, type VitalValues } from './vitalsValidation';

const empty: VitalValues = {
  bloodPressureSystolic: null,
  bloodPressureDiastolic: null,
  heartRate: null,
  temperature: null,
  weight: null,
  height: null,
  oxygenSaturation: null,
  respiratoryRate: null,
};

describe('vitals validation', () => {
  it('requires a measurement and a complete blood pressure pair', () => {
    expect(validateVitals(empty).errors).toContain('Enter at least one measurement.');
    expect(
      validateVitals({ ...empty, bloodPressureSystolic: 120 }).errors,
    ).toContain('Blood pressure requires both systolic and diastolic values.');
  });

  it('rejects impossible values and reversed blood pressure', () => {
    const result = validateVitals({
      ...empty,
      bloodPressureSystolic: 70,
      bloodPressureDiastolic: 90,
      oxygenSaturation: 120,
    });
    expect(result.errors).toContain('Systolic blood pressure must be greater than diastolic.');
    expect(result.errors).toContain('Oxygen saturation must be between 50 and 100%.');
  });

  it('warns instead of blocking a possible critical value', () => {
    const result = validateVitals({
      ...empty,
      bloodPressureSystolic: 190,
      bloodPressureDiastolic: 125,
      oxygenSaturation: 88,
    });
    expect(result.errors).toEqual([]);
    expect(result.warnings).toHaveLength(3);
  });

  it('accepts an ordinary set', () => {
    expect(
      validateVitals({
        ...empty,
        bloodPressureSystolic: 128,
        bloodPressureDiastolic: 76,
        heartRate: 72,
        temperature: 36.8,
        oxygenSaturation: 98,
      }),
    ).toEqual({ errors: [], warnings: [], critical: [] });
  });
});
