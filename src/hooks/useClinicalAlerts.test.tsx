// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

/**
 * Alert generation runs on every dashboard mount (ClinicalAlertsWidget).
 *
 * It used to decide "already alerted?" from the hook's `alerts` state, still
 * empty at mount, so each visit inserted another copy of every alert — one
 * end-to-end run left 81 identical open alerts for a single patient. And it
 * only ever knew which alerts were open, so a dismissed alert came straight
 * back on the next visit while its reading was still recent.
 */

type Row = Record<string, unknown>;
let rows: Record<string, Row[]> = {};
let failingTable: string | null = null;
const inserts: Row[] = [];

/** A query builder that honours eq() and in(), which is what the hook's decisions rest on. */
function query(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  const builder: Record<string, unknown> = {};
  for (const method of ['select', 'or', 'order', 'limit', 'lt']) builder[method] = () => builder;
  builder.eq = (column: string, value: unknown) => {
    filters.push((row) => row[column] === value);
    return builder;
  };
  builder.in = (column: string, values: unknown[]) => {
    filters.push((row) => values.includes(row[column]));
    return builder;
  };
  builder.then = (resolve: (value: unknown) => unknown) =>
    resolve(
      table === failingTable
        ? { data: null, error: { message: 'unavailable' } }
        : { data: (rows[table] ?? []).filter((row) => filters.every((f) => f(row))), error: null },
    );
  builder.insert = async (row: Row) => {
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

const highBp = (id: string, patient: string): Row => ({
  id,
  physician_id: 'phys-1',
  patient_id: patient,
  patient_name: patient,
  blood_pressure_systolic: 168,
  blood_pressure_diastolic: 96,
});

const alert = (type: string, patient: string, source: string | null, dismissed: boolean): Row => ({
  physician_id: 'phys-1',
  alert_type: type,
  patient_id: patient,
  source_id: source,
  is_dismissed: dismissed,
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
  failingTable = null;
  inserts.length = 0;
});

describe('generating clinical alerts', () => {
  it('raises one alert per patient, not one per visit to the dashboard', async () => {
    rows.vitals = [highBp('v1', 'p1')];

    await visitDashboard();
    await visitDashboard();
    await visitDashboard();

    expect(inserts).toHaveLength(1);
  });

  it('raises one alert per patient however many abnormal readings they have, for the latest', async () => {
    rows.vitals = [highBp('v2', 'p1'), highBp('v1', 'p1'), highBp('v3', 'p2')];

    await visitDashboard();

    expect(inserts.map((row) => [row.patient_id, row.source_id])).toEqual([['p1', 'v2'], ['p2', 'v3']]);
  });

  it('leaves an alert that is already open alone', async () => {
    rows.clinical_alerts = [alert('abnormal-vital', 'p1', null, false)];
    rows.vitals = [highBp('v1', 'p1')];
    rows.lab_results = [
      { id: 'l1', physician_id: 'phys-1', patient_id: 'p1', test_name: 'Potassium', value: 6.1, unit: 'mmol/L', is_abnormal: true },
    ];

    await visitDashboard();

    // The open vital alert suppresses only its own kind: the lab is new.
    expect(inserts.map((row) => row.alert_type)).toEqual(['lab-abnormal']);
  });

  it('does not raise again for a reading whose alert was dismissed', async () => {
    rows.clinical_alerts = [alert('abnormal-vital', 'p1', 'v1', true)];
    rows.vitals = [highBp('v1', 'p1')];

    await visitDashboard();
    await visitDashboard();

    expect(inserts).toHaveLength(0);
  });

  it('raises again when a new abnormal reading arrives after a dismissal', async () => {
    rows.clinical_alerts = [alert('abnormal-vital', 'p1', 'v1', true)];
    rows.vitals = [highBp('v2', 'p1'), highBp('v1', 'p1')];

    await visitDashboard();

    expect(inserts.map((row) => row.source_id)).toEqual(['v2']);
  });

  it('raises nothing when it cannot tell what has been alerted, rather than repeating itself', async () => {
    failingTable = 'clinical_alerts';
    rows.vitals = [highBp('v1', 'p1')];

    await visitDashboard();

    expect(inserts).toHaveLength(0);
  });
});
