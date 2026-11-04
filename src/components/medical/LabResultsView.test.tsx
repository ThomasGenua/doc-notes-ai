// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const state = vi.hoisted(() => ({
  owner: 'physician-a',
  responses: [] as Array<{ data: Array<Record<string, unknown>> | null; error: { message: string } | null }>,
  requests: [] as Array<{ table: string; owner: string | null }>,
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: state.owner ? { id: state.owner } : null }) }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      let owner: string | null = null;
      const query = {
        select: () => query,
        eq: (column: string, value: string) => { if (column === 'physician_id') owner = value; return query; },
        order: () => query,
        then: (resolve: (value: unknown) => unknown) => {
          state.requests.push({ table, owner });
          return Promise.resolve(resolve(state.responses.shift() ?? { data: [], error: null }));
        },
      };
      return query;
    },
  },
}));
vi.mock('./LabTrendChart', () => ({ LabTrendChart: () => null }));
vi.mock('./ResultFollowthroughPanel', () => ({
  ResultFollowthroughPanel: ({ patientId, initialSource }: { patientId: string; initialSource: { id: string } }) => {
    return <p>Follow-up source: {initialSource.id} for patient {patientId}</p>;
  },
}));

import { LabResultsView } from './LabResultsView';

function result(overrides: Record<string, unknown> = {}) {
  return {
    id: 'lab-1',
    patient_id: 'patient-1',
    patient_name: 'Synthetic Patient',
    test_name: 'Glucose',
    test_category: 'other',
    value: '0',
    unit: 'mmol/L',
    reference_range: '3.9-5.5',
    is_abnormal: true,
    test_date: '2026-09-30',
    notes: null,
    physician_notes: null,
    released_to_patient: false,
    released_at: null,
    created_at: '2026-09-30T12:00:00.000Z',
    ...overrides,
  };
}

beforeEach(() => {
  state.owner = 'physician-a';
  state.responses = [];
  state.requests = [];
});
afterEach(cleanup);

describe('lab results load state', () => {
  it('does not present a read failure as an empty results list and allows retry', async () => {
    state.responses.push({ data: null, error: { message: 'Unavailable' } }, { data: [], error: null });
    render(<LabResultsView onNewLab={vi.fn()} />);

    expect((await screen.findByRole('alert')).textContent).toContain('Lab results could not be loaded. Do not treat this as an empty list.');
    expect(screen.queryByText('No lab results')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('No lab results')).toBeTruthy();
    expect(state.requests).toEqual([
      { table: 'lab_results', owner: 'physician-a' },
      { table: 'lab_results', owner: 'physician-a' },
    ]);
  });

  it('preserves the last successful results and reports when refresh fails', async () => {
    state.responses.push({ data: [result()], error: null }, { data: null, error: { message: 'Unavailable' } });
    render(<LabResultsView onNewLab={vi.fn()} />);
    expect(await screen.findByText('Glucose')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh lab results' }));
    expect((await screen.findByRole('alert')).textContent).toContain('The results shown may be out of date.');
    expect(screen.getByText('Glucose')).toBeTruthy();
  });

  it('keeps zero-valued results and scopes each read to the signed-in physician', async () => {
    state.responses.push({ data: [result()], error: null });
    render(<LabResultsView onNewLab={vi.fn()} />);
    expect(await screen.findByText('0 mmol/L')).toBeTruthy();
    expect(state.requests[0]).toEqual({ table: 'lab_results', owner: 'physician-a' });
  });

  it('opens the existing follow-up workflow for the exact patient-linked lab', async () => {
    state.responses.push({ data: [result()], error: null });
    render(<LabResultsView onNewLab={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open result follow-up for Glucose' }));
    expect(await screen.findByText('Follow-up source: lab-1 for patient patient-1')).toBeTruthy();
  });

  it('does not display the previous physician’s lab results after account change', async () => {
    state.responses.push({ data: [result()], error: null }, { data: [], error: null });
    const view = render(<LabResultsView onNewLab={vi.fn()} />);
    expect(await screen.findByText('Glucose')).toBeTruthy();

    state.owner = 'physician-b';
    view.rerender(<LabResultsView onNewLab={vi.fn()} />);
    expect(await screen.findByText('No lab results')).toBeTruthy();
    expect(screen.queryByText('Glucose')).toBeNull();
    expect(state.requests[1]).toEqual({ table: 'lab_results', owner: 'physician-b' });
  });
});
