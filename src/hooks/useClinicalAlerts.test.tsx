// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

/**
 * Alert generation runs on every dashboard mount (ClinicalAlertsWidget). It
 * used to decide "already alerted?" from the hook's `alerts` state, which is
 * still empty at mount — so each visit inserted another copy of every alert.
 * One end-to-end run left 81 identical open alerts for a single patient.
 */

let rows: Record<string, Array<Record<string, unknown>>> = {};
let openAlertsFail = false;
const inserts: Array<Record<string, unknown>> = [];

function query(table: string) {
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'or', 'order', 'limit', 'lt']) builder[method] = () => builder;
  builder.then = (resolve: (value: unknown) => unknown) =>
    resolve(
      table === 'clinical_alerts' && openAlertsFail
        ? { data: null, error: { message: 'unavailable' } }
        : { data: rows[table] ?? [], error: null },
    );
  builder.insert = async (row: Record<string, unknown>) => {
    inserts.push(row);
    (rows[table] ??= []).push({ ...row, is_dismissed: false });
    return { error: null };
  };
  return builder;
}

vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (table: string) => query(table) } }));
// One object for every render, as the real provider gives: a fresh one per
// render would re-create fetchAlerts, and its effect, on every render.
const session = { user: { id: 'phys-1' } };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => session }));

const { useClinicalAlerts } = await import('./useClinicalAlerts');

const highBp = (patient: string) => ({
  patient_id: patient,
  patient_name: patient,
  blood_pressure_systolic: 168,
  blood_pressure_diastolic: 96,
});

async function visitDashboard() {
  const { result, unmount } = renderHook(() => useClinicalAlerts());
  await act(async () => {
    await result.current.generateAlerts();
  });
  unmount();
}

beforeEach(() => {
  rows = {};
  openAlertsFail = false;
  inserts.length = 0;
});

describe('generating clinical alerts', () => {
  it('raises one alert per patient, not one per visit to the dashboard', async () => {
    rows.vitals = [highBp('p1')];

    await visitDashboard();
    await visitDashboard();
    await visitDashboard();

    expect(inserts).toHaveLength(1);
  });

  it('raises one alert per patient however many abnormal readings they have', async () => {
    rows.vitals = [highBp('p1'), highBp('p1'), highBp('p2')];

    await visitDashboard();

    expect(inserts.map((row) => row.patient_id)).toEqual(['p1', 'p2']);
  });

  it('leaves an alert that is already open alone', async () => {
    rows.clinical_alerts = [{ alert_type: 'abnormal-vital', patient_id: 'p1', is_dismissed: false }];
    rows.vitals = [highBp('p1')];
    rows.lab_results = [{ patient_id: 'p1', test_name: 'Potassium', value: 6.1, unit: 'mmol/L', is_abnormal: true }];

    await visitDashboard();

    // The open vital alert suppresses only its own kind: the lab is new.
    expect(inserts.map((row) => row.alert_type)).toEqual(['lab-abnormal']);
  });

  it('raises nothing when the open alerts cannot be read, rather than duplicating them', async () => {
    openAlertsFail = true;
    rows.vitals = [highBp('p1')];

    await visitDashboard();

    expect(inserts).toHaveLength(0);
  });
});
