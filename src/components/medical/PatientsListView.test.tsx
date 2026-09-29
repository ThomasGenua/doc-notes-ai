// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  user: { id: 'doc' },
  demo: { isDemoMode: false },
  rows: [] as Array<Record<string, unknown>>,
  pages: [] as Array<[number, number]>,
  failPatients: false,
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/hooks/useDemoMode', () => ({ useDemoMode: () => mocks.demo }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/utils/exportUtils', () => ({ exportPatientsToCSV: vi.fn() }));
vi.mock('./PatientImportDialog', () => ({ PatientImportDialog: () => null }));
vi.mock('./PatientMergeDialog', () => ({ PatientMergeDialog: () => null }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: vi.fn(),
    from: (table: string) => {
      let from = 0;
      let to = Number.MAX_SAFE_INTEGER;
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'is', 'order']) chain[m] = () => chain;
      chain.range = (a: number, b: number) => { from = a; to = b; mocks.pages.push([a, b]); return chain; };
      chain.then = (resolve: (value: unknown) => unknown) => {
        if (table === 'pinned_patients') return resolve({ data: [], error: null });
        if (mocks.failPatients) return resolve({ data: null, error: { message: 'network' } });
        return resolve({ data: mocks.rows.slice(from, to + 1), error: null });
      };
      return chain;
    },
  },
}));

import { PatientsListView } from './PatientsListView';

const row = (i: number) => ({
  id: `p${i}`, first_name: `First${i}`, last_name: `Last${String(i).padStart(4, '0')}`, date_of_birth: '1962-04-11', gender: null, phone: null,
  email: null, address: null, allergies: [], medical_history: [], current_medications: [], emergency_contact_name: null,
  emergency_contact_phone: null, created_at: '2024-01-01T00:00:00Z', updated_at: '2024-01-01T00:00:00Z', archived_at: null,
  archive_reason: null, legal_hold: false, retention_until: null, photo_url: null,
});

beforeEach(() => { mocks.rows = []; mocks.pages = []; mocks.failPatients = false; });
afterEach(cleanup);

describe('the patient list', () => {
  it('shows patients beyond the first thousand', async () => {
    // One page and a few more: just past the server's 1,000-row cap.
    mocks.rows = Array.from({ length: 1003 }, (_, i) => row(i));
    render(<PatientsListView onSelectPatient={() => {}} onNewPatient={() => {}} />);
    await screen.findByText('Last0000, First0', { exact: false });
    fireEvent.change(screen.getByPlaceholderText('Search by name, phone, allergy, medication, or condition...'), { target: { value: 'Last1002' } });
    await screen.findByText(/Last1002/);
    expect(mocks.pages).toEqual([[0, 999], [1000, 1999]]);
    // Rendering a thousand cards is slow on a busy machine.
  }, 90_000);

  it('counts the birthday on the day, not the evening before', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 3, 10, 21, 0)); // 10 April 2026, 9 p.m.: the evening before a 11 April birthday
      mocks.rows = [row(1)];
      render(<PatientsListView onSelectPatient={() => {}} onNewPatient={() => {}} />);
      await screen.findByText(/Last0001/);
      expect(screen.getByText('63 years old')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('says the list could not be loaded, with a retry, instead of looking empty', async () => {
    mocks.failPatients = true;
    render(<PatientsListView onSelectPatient={() => {}} onNewPatient={() => {}} />);
    await screen.findByText('Patients could not be loaded');
    expect(screen.queryByText('No patients yet')).toBeNull();

    mocks.failPatients = false;
    mocks.rows = [row(7)];
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText(/Last0007/);
    await waitFor(() => expect(screen.queryByText('Patients could not be loaded')).toBeNull());
  });
});
