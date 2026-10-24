// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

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
const updates: Array<{ id: unknown; changes: Row }> = [];

/** A query builder that honours eq() and in(), which is what the hook's decisions rest on. */
function query(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  const builder: Record<string, unknown> = {};
  let pendingUpdate: Row | null = null;
  let limitTo = Infinity;
  for (const method of ['select', 'or', 'order', 'lt']) builder[method] = () => builder;
  builder.limit = (n: number) => {
    limitTo = n;
    return builder;
  };
  builder.neq = (column: string, value: unknown) => {
    filters.push((row) => row[column] !== value);
    return builder;
  };
  builder.update = (changes: Row) => {
    pendingUpdate = changes;
    return builder;
  };
  builder.eq = (column: string, value: unknown) => {
    filters.push((row) => row[column] === value);
    return builder;
  };
  builder.in = (column: string, values: unknown[]) => {
    filters.push((row) => values.includes(row[column]));
    return builder;
  };
  builder.then = (resolve: (value: unknown) => unknown) => {
    const matching = (rows[table] ?? []).filter((row) => filters.every((f) => f(row))).slice(0, limitTo);
    if (pendingUpdate) {
      for (const row of matching) {
        updates.push({ id: row.id, changes: pendingUpdate });
        Object.assign(row, pendingUpdate);
      }
      return resolve({ data: null, error: null });
    }
    return resolve(
      table === failingTable
        ? { data: null, error: { message: 'unavailable' } }
        : { data: matching, error: null },
    );
  };
  builder.insert = async (row: Row) => {
    inserts.push(row);
    (rows[table] ??= []).push({ id: `alert-${inserts.length}`, ...row, is_dismissed: false, created_at: new Date().toISOString() });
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

// Entered in the order the ids suggest: v1 first.
const enteredAt = (id: string) => new Date(Date.UTC(2026, 5, 1, 12, Number(id.replace(/\D/g, '')))).toISOString();

const highBp = (id: string, patient: string): Row => ({
  id,
  physician_id: 'phys-1',
  patient_id: patient,
  patient_name: patient,
  blood_pressure_systolic: 168,
  blood_pressure_diastolic: 96,
  created_at: enteredAt(id),
});

const alert = (type: string, patient: string, source: string | null, dismissed: boolean, severity = 'warning'): Row => ({
  id: `existing-${type}-${patient}-${source}`,
  physician_id: 'phys-1',
  alert_type: type,
  patient_id: patient,
  source_id: source,
  severity,
  is_dismissed: dismissed,
  created_at: new Date().toISOString(),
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
  updates.length = 0;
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
    // Open, and already about this reading.
    rows.clinical_alerts = [alert('abnormal-vital', 'p1', 'v1', false)];
    rows.vitals = [highBp('v1', 'p1')];
    rows.lab_results = [
      { id: 'l1', physician_id: 'phys-1', patient_id: 'p1', test_name: 'Potassium', value: 6.1, unit: 'mmol/L', is_abnormal: true },
    ];

    await visitDashboard();

    // The open vital alert suppresses only its own kind: the lab is new.
    expect(inserts.map((row) => row.alert_type)).toEqual(['lab-abnormal']);
    expect(updates).toEqual([]);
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

  describe('critical readings', () => {
    const critical = (id: string, patient: string, over: Row): Row => ({
      id, physician_id: 'phys-1', patient_id: patient, patient_name: patient, created_at: enteredAt(id), ...over,
    });

    it.each([
      ['heart rate of 32', { heart_rate: 32 }],
      ['systolic of 192', { blood_pressure_systolic: 192, blood_pressure_diastolic: 100 }],
      ['temperature of 40.4', { temperature: '40.4' }],
      ['respiratory rate of 34', { respiratory_rate: 34 }],
      ['SpO2 of 86', { oxygen_saturation: 86 }],
    ])('raises a CRITICAL alert for a %s', async (_label, over) => {
      // Only SpO2 ever raised a critical alert before; the rest were "warning" or nothing.
      rows.vitals = [critical('v1', 'p1', over)];
      await visitDashboard();
      expect(inserts).toHaveLength(1);
      expect(inserts[0]).toMatchObject({ severity: 'critical', title: 'Critical Vital Signs' });
    });

    it('names the critical value in the alert, not the first abnormal one', async () => {
      rows.vitals = [critical('v1', 'p1', { heart_rate: 104, oxygen_saturation: 86 })];
      await visitDashboard();
      expect(String(inserts[0]!.description)).toMatch(/^Critical: SpO2 86% \(low\)/);
    });

    it('raises a warning for the ranges the list flags: a low pressure, a fever, a fast breath', async () => {
      for (const [patient, over] of [
        ['p1', { blood_pressure_systolic: 86, blood_pressure_diastolic: 55 }],
        ['p2', { temperature: '38.3' }],
        ['p3', { respiratory_rate: 24 }],
      ] as const) rows.vitals = [...(rows.vitals ?? []), critical(`v${patient.slice(1)}`, patient, over)];
      await visitDashboard();
      expect(inserts.map((row) => row.severity)).toEqual(['warning', 'warning', 'warning']);
    });

    it('raises nothing for a reading that has been corrected', async () => {
      rows.vitals = [
        critical('v1', 'p1', { blood_pressure_systolic: 190, blood_pressure_diastolic: 118 }),
        // The correction: an ordinary reading that supersedes v1.
        { id: 'v2', physician_id: 'phys-1', patient_id: 'p1', patient_name: 'p1', blood_pressure_systolic: 119, blood_pressure_diastolic: 78, supersedes_id: 'v1', created_at: enteredAt('v2') },
      ];
      await visitDashboard();
      expect(inserts).toEqual([]);
    });

    it('updates the open alert to a worse reading instead of adding a second', async () => {
      rows.clinical_alerts = [alert('abnormal-vital', 'p1', 'v1', false)];
      rows.vitals = [highBp('v1', 'p1'), critical('v2', 'p1', { oxygen_saturation: 84 })];
      await visitDashboard();
      expect(inserts).toEqual([]);
      expect(updates).toHaveLength(1);
      expect(updates[0]!.changes).toMatchObject({ severity: 'critical', source_id: 'v2', title: 'Critical Vital Signs' });
    });

    it('does not bring an alert back after it was dismissed for that reading', async () => {
      rows.clinical_alerts = [alert('abnormal-vital', 'p1', 'v2', true, 'critical')];
      rows.vitals = [highBp('v1', 'p1'), critical('v2', 'p1', { oxygen_saturation: 84 })];
      await visitDashboard();
      await visitDashboard();
      expect(inserts).toEqual([]);
      expect(updates).toEqual([]);
    });
  });

  it('raises nothing when it cannot tell what has been alerted, rather than repeating itself', async () => {
    failingTable = 'clinical_alerts';
    rows.vitals = [highBp('v1', 'p1')];

    await visitDashboard();

    expect(inserts).toHaveLength(0);
  });
});

describe('reading the alerts back', () => {
  const row = (id: string, severity: string, minutesAgo: number): Row => ({
    id, physician_id: 'phys-1', patient_id: `p-${id}`, patient_name: id, alert_type: 'abnormal-vital', severity, title: id,
    is_dismissed: false, created_at: new Date(Date.UTC(2026, 5, 1, 12, 0) - minutesAgo * 60_000).toISOString(),
  });

  it('shows an old unacknowledged critical alert even under a long run of newer warnings', async () => {
    // Sixty newer warnings and one critical alert from last week: a plain
    // "newest fifty" would drop the critical one.
    rows.clinical_alerts = [...Array.from({ length: 60 }, (_, i) => row(`w${i}`, 'warning', i + 1)), row('critical-old', 'critical', 60 * 24 * 7)];
    const { result } = renderHook(() => useClinicalAlerts());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.alerts).toHaveLength(50);
    expect(result.current.alerts[0]!.id).toBe('critical-old');
    expect(result.current.criticalCount).toBe(1);
  });

  it('orders by severity, then recency', async () => {
    rows.clinical_alerts = [row('w-new', 'warning', 1), row('w-old', 'warning', 50), row('c-old', 'critical', 40), row('c-new', 'critical', 3)];
    const { result } = renderHook(() => useClinicalAlerts());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.alerts.map((a) => a.id)).toEqual(['c-new', 'c-old', 'w-new', 'w-old']);
  });

  it('reports a failed read instead of an empty list', async () => {
    failingTable = 'clinical_alerts';
    const { result } = renderHook(() => useClinicalAlerts());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.loadFailed).toBe(true);
  });

  it('reads nothing when it is told the caller already has the list', async () => {
    rows.clinical_alerts = [row('a', 'critical', 1)];
    const { result } = renderHook(() => useClinicalAlerts('p-a', { enabled: false }));
    await act(async () => { await Promise.resolve(); });
    expect(result.current.alerts).toEqual([]);
  });
});
