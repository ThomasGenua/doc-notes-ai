// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ user: { id: 'doc' }, rows: [] as Array<Record<string, unknown>> }));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/utils/exportUtils', () => ({ exportVitalsToCSV: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.order = () => chain;
      chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: mocks.rows, error: null });
      return chain;
    },
  },
}));
// recharts measures its container, which jsdom cannot: record what would be drawn.
vi.mock('recharts', () => {
  const Nothing = () => null;
  return {
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    LineChart: ({ data }: { data: unknown[] }) => <div data-testid="trend" data-points={JSON.stringify(data)} />,
    Line: Nothing, XAxis: Nothing, YAxis: Nothing, CartesianGrid: Nothing, Tooltip: Nothing, Legend: Nothing,
  };
});

import { VitalsView } from './VitalsView';

let n = 0;
const vital = (over: Record<string, unknown>) => ({
  id: `v${++n}`, physician_id: 'doc', patient_id: 'pat-1', patient_name: 'Ada Okoye', recorded_at: new Date(2026, 5, 1, 9, 0 + n).toISOString(),
  created_at: new Date(2026, 5, 1, 9, 0 + n).toISOString(), updated_at: new Date(2026, 5, 1, 9, 0 + n).toISOString(), measurement_source: 'manual',
  critical_warning_acknowledged: false, ...over,
});

const open = async () => {
  render(<VitalsView onNewVitals={() => {}} onCorrectVitals={() => {}} />);
  await waitFor(() => expect(mocks.rows.length === 0 || screen.queryAllByText(/Ada|Sam|Ben/).length > 0).toBe(true));
};

beforeEach(() => { mocks.rows = []; n = 0; });
afterEach(cleanup);

describe('flags in the vitals list', () => {
  const flagged = async (over: Record<string, unknown>) => {
    mocks.rows = [vital(over)];
    await open();
    await screen.findByText('Ada Okoye');
    return screen.queryByText(/High|Low|Fever/)?.textContent ?? null;
  };

  it.each([
    ['a high systolic', { blood_pressure_systolic: 152, blood_pressure_diastolic: 84 }, 'High systolic'],
    ['a low systolic', { blood_pressure_systolic: 84, blood_pressure_diastolic: 58 }, /Low systolic/],
    ['a high diastolic', { blood_pressure_systolic: 132, blood_pressure_diastolic: 96 }, /High diastolic/],
    ['a low diastolic', { blood_pressure_systolic: 100, blood_pressure_diastolic: 55 }, /Low diastolic/],
    ['a fast pulse', { heart_rate: 118 }, 'High heart rate'],
    ['a slow pulse', { heart_rate: 52 }, 'Low heart rate'],
    ['a fever', { temperature: '38.4' }, 'Fever'],
    ['a low temperature', { temperature: '35.6' }, 'Low temperature'],
    ['a low SpO2', { oxygen_saturation: 92 }, 'Low O2'],
    ['fast breathing', { respiratory_rate: 24 }, 'High respiratory rate'],
    ['slow breathing', { respiratory_rate: 9 }, 'Low respiratory rate'],
  ])('flags %s', async (_label, over, expected) => {
    const text = await flagged(over);
    expect(text).not.toBeNull();
    expect(text).toMatch(expected as RegExp | string);
  });

  it('flags nothing in an ordinary set', async () => {
    expect(await flagged({ blood_pressure_systolic: 122, blood_pressure_diastolic: 78, heart_rate: 70, temperature: '36.8', oxygen_saturation: 98, respiratory_rate: 16 })).toBeNull();
  });

  it('flags a fever at 38.0, where "above 38" missed it', async () => {
    expect(await flagged({ temperature: '38.0' })).toBe('Fever');
  });
});

describe('corrected readings', () => {
  it('keeps a corrected reading in the list, marked, with no flag, and the correction flagged on its own values', async () => {
    const wrong = vital({ id: 'wrong', blood_pressure_systolic: 190, blood_pressure_diastolic: 118 });
    const fix = vital({ id: 'fix', blood_pressure_systolic: 119, blood_pressure_diastolic: 78, supersedes_id: 'wrong', correction_reason: 'Typo' });
    mocks.rows = [fix, wrong];
    await open();
    await screen.findByText('Corrected by a later reading');
    expect(screen.queryByText(/High systolic/)).toBeNull();
    expect(screen.getByText('190/118')).toBeTruthy();
  });

  it('leaves a corrected reading out of the trend', async () => {
    const good = vital({ id: 'good', blood_pressure_systolic: 121, blood_pressure_diastolic: 79, recorded_at: new Date(2026, 5, 1, 8, 0).toISOString() });
    const wrong = vital({ id: 'wrong', blood_pressure_systolic: 190, blood_pressure_diastolic: 118, recorded_at: new Date(2026, 5, 2, 8, 0).toISOString() });
    const fix = vital({ id: 'fix', blood_pressure_systolic: 119, blood_pressure_diastolic: 78, supersedes_id: 'wrong', recorded_at: new Date(2026, 5, 2, 8, 5).toISOString() });
    mocks.rows = [fix, wrong, good];
    await open();
    fireEvent.click((await screen.findAllByText('Ada Okoye'))[0]!);
    const points = JSON.parse((await screen.findAllByTestId('trend'))[0]!.getAttribute('data-points')!);
    expect(points.map((p: { systolic: number }) => p.systolic)).toEqual([121, 119]);
  });
});

describe('trends by patient, not by name', () => {
  it('draws one patient’s readings only, even when another patient has the same name', async () => {
    mocks.rows = [
      vital({ id: 'a1', patient_id: 'pat-1', heart_rate: 70 }),
      vital({ id: 'a2', patient_id: 'pat-1', heart_rate: 72 }),
      vital({ id: 'b1', patient_id: 'pat-2', patient_name: 'Ada Okoye', heart_rate: 90 }),
      vital({ id: 'b2', patient_id: 'pat-2', patient_name: 'Ada Okoye', heart_rate: 92 }),
    ];
    await open();
    // Click the card whose reading is 90 bpm: that is the second Ada.
    fireEvent.click(screen.getByText('90 bpm').closest('.cursor-pointer')!);
    const points = JSON.parse((await screen.findAllByTestId('trend'))[0]!.getAttribute('data-points')!);
    expect(points.map((p: { heartRate: number }) => p.heartRate).sort()).toEqual([90, 92]);
    // Only the selected patient's cards carry the highlight ring.
    expect(document.querySelectorAll('.ring-2')).toHaveLength(2);
  });
});
