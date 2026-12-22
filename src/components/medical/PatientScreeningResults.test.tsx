// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  tables: {} as Record<string, { data: unknown[] | null; error: { message: string } | null }>,
  filters: [] as string[],
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'order', 'limit']) chain[method] = () => chain;
      chain.eq = (column: string, value: unknown) => { mocks.filters.push(`${table}.${column}=${value}`); return chain; };
      chain.then = (resolve: (value: unknown) => unknown) => resolve(mocks.tables[table] ?? { data: [], error: null });
      return chain;
    },
  },
}));

import { PatientScreeningResults } from './PatientScreeningResults';

const phq9 = (patch: Record<string, unknown> = {}) => ({
  id: 'phq', screening_type: 'PHQ-9', responses: { q1: 3, q9: 0 }, total_score: 3, severity: 'Minimal',
  completed_at: '2026-12-20T15:00:00Z', notes: null, ...patch,
});

beforeEach(() => { mocks.tables = {}; mocks.filters = []; });
afterEach(cleanup);

describe('questionnaires from the portal, in the chart', () => {
  it('shows nothing for a patient who never sent one', async () => {
    const { container } = render(<PatientScreeningResults patientId="p1" />);
    await vi.waitFor(() => expect(mocks.filters).toHaveLength(4));
    expect(container.innerHTML).toBe('');
    // Only what the patient sent themselves: the clinic's own are recorded elsewhere.
    expect(mocks.filters).toContain('behavioral_screenings.completed_by=patient');
    expect(mocks.filters).toContain('sdoh_screenings.patient_id=p1');
  });

  it('opens an answer about self-harm, however old, and says so in words', async () => {
    mocks.tables.behavioral_screenings = {
      data: [
        phq9({ id: 'new', completed_at: '2026-12-21T15:00:00Z' }),
        phq9({ id: 'old', completed_at: '2026-11-02T15:00:00Z', responses: { q9: 2 }, notes: 'Please call me.' }),
      ],
      error: null,
    };
    render(<PatientScreeningResults patientId="p1" />);
    expect(await screen.findByText('Reported thoughts of self-harm')).toBeTruthy();
    const [newest, older] = [...document.querySelectorAll('details')];
    expect(newest!.open).toBe(true);
    expect(older!.open).toBe(true);
    expect(older!.textContent).toContain('More than half the days');
    expect(older!.textContent).toContain('Please call me.');
    expect(newest!.textContent).not.toContain('self-harm');
  });

  it('puts the social needs check-in in date order with the others', async () => {
    mocks.tables.behavioral_screenings = { data: [phq9()], error: null };
    mocks.tables.sdoh_screenings = {
      data: [{ id: 'needs', screening_type: 'PRAPARE', responses: { interpersonal_safety: false }, total_score: 1, risk_level: 'moderate', completed_at: '2026-12-21T09:00:00Z', notes: null }],
      error: null,
    };
    render(<PatientScreeningResults patientId="p1" />);
    expect(await screen.findByText('Does not feel safe at home')).toBeTruthy();
    expect([...document.querySelectorAll('summary')].map((summary) => summary.textContent?.slice(0, 6))).toEqual(['Social', 'PHQ-9 ']);
  });

  it('never lets a failed read look like "none sent", and reads again on request', async () => {
    mocks.tables.sdoh_screenings = { data: null, error: { message: 'boom' } };
    render(<PatientScreeningResults patientId="p1" />);
    expect((await screen.findByRole('alert')).textContent).toContain('could not be loaded');
    mocks.tables.sdoh_screenings = { data: [], error: null };
    mocks.tables.behavioral_screenings = { data: [phq9()], error: null };
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/^PHQ-9/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
