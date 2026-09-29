import { describe, expect, it } from 'vitest';
import { alertTextFor, planVitalAlerts, type AlertCandidate, type ExistingVitalAlert } from './vitalAlerts';

const T = (minute: number) => new Date(Date.UTC(2026, 5, 1, 12, minute)).toISOString();

let n = 0;
const reading = (over: Partial<AlertCandidate> & { minute: number }): AlertCandidate => {
  const { minute, ...rest } = over;
  return { id: `v${++n}`, patient_id: 'pat-1', patient_name: 'Ada Okoye', created_at: T(minute), ...rest };
};

describe('alert text', () => {
  it('names the value that made an alert critical, not the first abnormal one it finds', () => {
    // The old text described the heart rate here and never mentioned the SpO2.
    const text = alertTextFor({ heartRate: 104, oxygenSaturation: 86 })!;
    expect(text.severity).toBe('critical');
    expect(text.title).toBe('Critical Vital Signs');
    expect(text.description).toBe('Critical: SpO2 86% (low). Also outside the usual range: Heart rate 104 bpm (high).');
  });

  it('names every critical value', () => {
    const text = alertTextFor({ systolic: 192, diastolic: 126, heartRate: 34 })!;
    expect(text.description).toContain('Blood pressure 192/126 mmHg (high)');
    expect(text.description).toContain('Heart rate 34 bpm (low)');
  });

  it('is a warning, worded as such, when nothing is critical', () => {
    const text = alertTextFor({ systolic: 150, diastolic: 95 })!;
    expect(text.severity).toBe('warning');
    expect(text.title).toBe('Abnormal Vital Signs');
    expect(text.description).toBe('Outside the usual range: Blood pressure 150/95 mmHg (high).');
  });

  it('shows a low pressure as low and both halves of it', () => {
    expect(alertTextFor({ systolic: 76, diastolic: 44 })!.description).toContain('Blood pressure 76/44 mmHg (low)');
  });

  it('raises nothing for an ordinary reading', () => {
    expect(alertTextFor({ systolic: 120, diastolic: 78, heartRate: 70 })).toBeNull();
  });

  it('flags fever, tachypnoea and a low temperature', () => {
    expect(alertTextFor({ temperature: 38.4 })!.severity).toBe('warning');
    expect(alertTextFor({ temperature: 40.2 })!.severity).toBe('critical');
    expect(alertTextFor({ respiratoryRate: 24 })!.description).toContain('Respiratory rate 24/min');
  });
});

describe('planning vital-sign alerts', () => {
  const none = new Map<string, number>();

  it('raises a critical alert for a critical reading', () => {
    const r = reading({ minute: 1, heart_rate: 32 });
    const plan = planVitalAlerts({ candidates: [r], supersededIds: new Set(), existing: [], sourceEnteredAt: none });
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ kind: 'insert', patientId: 'pat-1', sourceId: r.id, text: { severity: 'critical' } });
  });

  it('raises nothing for a corrected reading', () => {
    const wrong = reading({ minute: 1, blood_pressure_systolic: 190, blood_pressure_diastolic: 110 });
    expect(planVitalAlerts({ candidates: [wrong], supersededIds: new Set([wrong.id]), existing: [], sourceEnteredAt: none })).toEqual([]);
  });

  it('raises nothing again for a reading that has had an alert, dismissed or not', () => {
    const r = reading({ minute: 1, heart_rate: 32 });
    const dismissed: ExistingVitalAlert = { id: 'a1', patient_id: 'pat-1', source_id: r.id, severity: 'critical', is_dismissed: true };
    expect(
      planVitalAlerts({ candidates: [r], supersededIds: new Set(), existing: [dismissed], sourceEnteredAt: new Map([[r.id, Date.parse(r.created_at)]]) }),
    ).toEqual([]);
  });

  it('raises a new alert for a new critical reading after the earlier one was dismissed', () => {
    const first = reading({ minute: 1, heart_rate: 32 });
    const second = reading({ minute: 30, heart_rate: 30 });
    const plan = planVitalAlerts({
      candidates: [first, second],
      supersededIds: new Set(),
      existing: [{ id: 'a1', patient_id: 'pat-1', source_id: first.id, severity: 'critical', is_dismissed: true }],
      sourceEnteredAt: new Map([[first.id, Date.parse(first.created_at)]]),
    });
    expect(plan).toEqual([expect.objectContaining({ kind: 'insert', sourceId: second.id })]);
  });

  it('does not bring back an older reading when the newer alert is dismissed', () => {
    const older = reading({ minute: 1, oxygen_saturation: 93 });
    const newer = reading({ minute: 30, oxygen_saturation: 92 });
    const plan = planVitalAlerts({
      candidates: [older, newer],
      supersededIds: new Set(),
      existing: [{ id: 'a1', patient_id: 'pat-1', source_id: newer.id, severity: 'warning', is_dismissed: true }],
      sourceEnteredAt: new Map([[newer.id, Date.parse(newer.created_at)]]),
    });
    expect(plan).toEqual([]);
  });

  it('updates the open alert when a worse reading arrives, rather than adding a second', () => {
    const warn = reading({ minute: 1, blood_pressure_systolic: 150, blood_pressure_diastolic: 90 });
    const crit = reading({ minute: 20, blood_pressure_systolic: 195, blood_pressure_diastolic: 121 });
    const plan = planVitalAlerts({
      candidates: [warn, crit],
      supersededIds: new Set(),
      existing: [{ id: 'a1', patient_id: 'pat-1', source_id: warn.id, severity: 'warning', is_dismissed: false }],
      sourceEnteredAt: new Map([[warn.id, Date.parse(warn.created_at)]]),
    });
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ kind: 'update', alertId: 'a1', sourceId: crit.id, text: { severity: 'critical' } });
  });

  it('updates the open alert to a newer reading of the same severity', () => {
    const a = reading({ minute: 1, heart_rate: 120 });
    const b = reading({ minute: 20, heart_rate: 128 });
    const plan = planVitalAlerts({
      candidates: [a, b],
      supersededIds: new Set(),
      existing: [{ id: 'a1', patient_id: 'pat-1', source_id: a.id, severity: 'warning', is_dismissed: false }],
      sourceEnteredAt: new Map([[a.id, Date.parse(a.created_at)]]),
    });
    expect(plan).toEqual([expect.objectContaining({ kind: 'update', alertId: 'a1', sourceId: b.id })]);
  });

  it('does not downgrade an unacknowledged critical alert to a newer, milder reading', () => {
    const crit = reading({ minute: 1, oxygen_saturation: 84 });
    const mild = reading({ minute: 20, oxygen_saturation: 93 });
    expect(
      planVitalAlerts({
        candidates: [crit, mild],
        supersededIds: new Set(),
        existing: [{ id: 'a1', patient_id: 'pat-1', source_id: crit.id, severity: 'critical', is_dismissed: false }],
        sourceEnteredAt: new Map([[crit.id, Date.parse(crit.created_at)]]),
      }),
    ).toEqual([]);
  });

  it('raises for a critical reading measured earlier but entered later', () => {
    // Entry order, not measurement time, decides what is new.
    const warn = reading({ minute: 30, heart_rate: 120 });
    const lateCritical = reading({ minute: 50, heart_rate: 30, recorded_at: T(-60) } as never);
    const plan = planVitalAlerts({
      candidates: [warn, lateCritical],
      supersededIds: new Set(),
      existing: [{ id: 'a1', patient_id: 'pat-1', source_id: warn.id, severity: 'warning', is_dismissed: false }],
      sourceEnteredAt: new Map([[warn.id, Date.parse(warn.created_at)]]),
    });
    expect(plan).toEqual([expect.objectContaining({ kind: 'update', sourceId: lateCritical.id })]);
  });

  it('keeps patients apart and skips a reading with no patient', () => {
    const a = reading({ minute: 1, heart_rate: 32 });
    const b = reading({ minute: 2, heart_rate: 31, patient_id: 'pat-2', patient_name: 'Ben Larsson' });
    const orphan = reading({ minute: 3, heart_rate: 30, patient_id: null });
    const plan = planVitalAlerts({ candidates: [a, b, orphan], supersededIds: new Set(), existing: [], sourceEnteredAt: none });
    expect(plan.map((p) => p.kind === 'insert' && p.patientId).sort()).toEqual(['pat-1', 'pat-2']);
  });

  it('picks the worst reading, then the newest, when several are new', () => {
    const warn = reading({ minute: 30, blood_pressure_systolic: 150, blood_pressure_diastolic: 95 });
    const crit = reading({ minute: 10, heart_rate: 30 });
    const plan = planVitalAlerts({ candidates: [warn, crit], supersededIds: new Set(), existing: [], sourceEnteredAt: none });
    expect(plan).toEqual([expect.objectContaining({ sourceId: crit.id })]);
  });

  it('raises nothing for readings that are all in range', () => {
    const fine = reading({ minute: 1, heart_rate: 70, blood_pressure_systolic: 120, blood_pressure_diastolic: 80 });
    expect(planVitalAlerts({ candidates: [fine], supersededIds: new Set(), existing: [], sourceEnteredAt: none })).toEqual([]);
  });
});
