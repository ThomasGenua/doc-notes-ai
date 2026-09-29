// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  user: { id: 'doc' },
  tables: {} as Record<string, unknown[]>,
  failing: new Set<string>(),
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'order']) chain[m] = () => chain;
      chain.then = (resolve: (value: unknown) => unknown) =>
        resolve(mocks.failing.has(table) ? { data: null, error: { message: 'boom' } } : { data: mocks.tables[table] ?? [], error: null });
      return chain;
    },
  },
}));

import { PatientTimeline } from './PatientTimeline';

const note = (id: string, over: Record<string, unknown>) => ({
  id, chief_complaint: `Complaint ${id}`, notes: `Text of note ${id}.`, diagnosis: `AI DIAGNOSIS ${id}`, status: 'draft', signed_at: null,
  created_at: new Date(2026, 4, Number(id.replace(/\D/g, '')) || 1, 10).toISOString(), ...over,
});

beforeEach(() => { mocks.tables = {}; mocks.failing.clear(); });
afterEach(cleanup);

describe('notes on the timeline', () => {
  it('labels each note as signed, rejected or an unsigned draft', async () => {
    mocks.tables.patient_notes = [
      note('1', { status: 'approved', signed_at: '2026-05-01T12:00:00Z' }),
      note('2', { status: 'rejected' }),
      note('3', { status: 'soap_pending' }),
    ];
    render(<PatientTimeline patientId="p" patientName="Ada Okoye" />);
    await screen.findByText('Complaint 1');
    expect(screen.getByText('Signed')).toBeTruthy();
    expect(screen.getByText('Rejected')).toBeTruthy();
    expect(screen.getByText('Unsigned draft')).toBeTruthy();
  });

  it('captions a note with its own text, never the AI draft’s diagnosis', async () => {
    mocks.tables.patient_notes = [note('1', { status: 'approved', signed_at: '2026-05-01T12:00:00Z' })];
    render(<PatientTimeline patientId="p" patientName="Ada Okoye" />);
    await screen.findByText('Text of note 1.');
    expect(screen.queryByText(/AI DIAGNOSIS/)).toBeNull();
  });

  it('says there is no note text when there is none, instead of showing a diagnosis', async () => {
    mocks.tables.patient_notes = [note('1', { notes: '', status: 'approved', signed_at: '2026-05-01T12:00:00Z' })];
    render(<PatientTimeline patientId="p" patientName="Ada Okoye" />);
    await screen.findByText('No note text recorded');
    expect(screen.queryByText(/AI DIAGNOSIS/)).toBeNull();
  });
});

describe('dates on the timeline', () => {
  it('shows a lab’s test date and a vaccine’s date on the day they were recorded', async () => {
    mocks.tables.lab_results = [{ id: 'l1', test_name: 'HbA1c', value: '6.1', unit: '%', test_date: '2026-03-04', created_at: '2026-03-06T15:00:00Z', is_abnormal: false }];
    mocks.tables.immunizations = [{ id: 'i1', vaccine_name: 'Tdap', dose_number: 1, administered_date: '2026-01-15', created_at: '2026-01-16T15:00:00Z' }];
    render(<PatientTimeline patientId="p" patientName="Ada Okoye" />);
    await screen.findByText('HbA1c');
    // new Date('2026-03-04') renders as Mar 3 in Toronto.
    expect(screen.getByText('Mar 4, 2026')).toBeTruthy();
    expect(screen.getByText('Jan 15, 2026')).toBeTruthy();
  });
});

describe('a timeline that could not be fully loaded', () => {
  it('says the history is incomplete, keeps what did load, and offers a retry', async () => {
    mocks.tables.patient_notes = [note('1', { status: 'approved', signed_at: '2026-05-01T12:00:00Z' })];
    mocks.failing.add('lab_results');
    render(<PatientTimeline patientId="p" patientName="Ada Okoye" />);
    await screen.findByText('Some of this history could not be loaded, so the timeline may be incomplete.');
    expect(screen.getByText('Complaint 1')).toBeTruthy();

    mocks.failing.clear();
    mocks.tables.lab_results = [{ id: 'l1', test_name: 'HbA1c', value: '6.1', unit: '%', test_date: '2026-03-04', created_at: '2026-03-06T15:00:00Z' }];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('HbA1c');
    await waitFor(() => expect(screen.queryByText(/timeline may be incomplete/)).toBeNull());
  });

  it('does not call a failed load an empty history', async () => {
    mocks.failing.add('patient_notes');
    render(<PatientTimeline patientId="p" patientName="Ada Okoye" />);
    await screen.findByRole('alert');
    expect(screen.queryByText('No timeline events for this patient')).toBeNull();
  });
});
