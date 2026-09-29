// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  user: { id: 'doc' },
  pinned: [] as string[],
  patients: [] as Array<Record<string, unknown>>,
  patientFilters: [] as string[],
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      for (const m of ['select', 'eq', 'order', 'limit']) chain[m] = () => chain;
      chain.in = (_c: string, ids: string[]) => { filters.push((r) => ids.includes(r.id as string)); return chain; };
      chain.is = (column: string, value: null) => {
        mocks.patientFilters.push(`${column} is ${value}`);
        filters.push((r) => r[column] === value);
        return chain;
      };
      chain.then = (resolve: (value: unknown) => unknown) =>
        resolve(
          table === 'pinned_patients'
            ? { data: mocks.pinned.map((id) => ({ patient_id: id })), error: null }
            : { data: mocks.patients.filter((r) => filters.every((f) => f(r))), error: null },
        );
      return chain;
    },
  },
}));

import { PinnedPatientsWidget } from './PinnedPatientsWidget';

const row = (id: string, last: string, over: Record<string, unknown> = {}) => ({
  id, first_name: 'Ada', last_name: last, date_of_birth: '1962-04-11', gender: null, phone: null, email: null, address: null, allergies: [],
  medical_history: [], current_medications: [], emergency_contact_name: null, emergency_contact_phone: null,
  created_at: '2024-01-01T00:00:00Z', updated_at: '2024-01-01T00:00:00Z', archived_at: null, archive_reason: null, legal_hold: false,
  retention_until: null, photo_url: null, ...over,
});

beforeEach(() => { mocks.pinned = []; mocks.patients = []; mocks.patientFilters = []; });
afterEach(cleanup);

describe('favourite patients', () => {
  it('lists active charts only', async () => {
    mocks.pinned = ['a', 'b'];
    mocks.patients = [row('a', 'Active'), row('b', 'Archived', { archived_at: '2025-01-01T00:00:00Z' })];
    render(<PinnedPatientsWidget onNavigate={() => {}} onSelectPatient={() => {}} />);
    await screen.findByText('Active, Ada');
    expect(screen.queryByText('Archived, Ada')).toBeNull();
    expect(mocks.patientFilters).toContain('archived_at is null');
  });

  it('opens the chart with its legal-hold state and photo, so the form is not a stripped copy', async () => {
    mocks.pinned = ['a'];
    mocks.patients = [row('a', 'Held', { legal_hold: true, photo_url: 'doc/photo.jpg', retention_until: '2033-12-31' })];
    const onSelectPatient = vi.fn();
    render(<PinnedPatientsWidget onNavigate={() => {}} onSelectPatient={onSelectPatient} />);
    fireEvent.click(await screen.findByText('Held, Ada'));
    const opened = onSelectPatient.mock.calls[0]![0];
    expect(opened).toMatchObject({ id: 'a', legalHold: true, photoUrl: 'doc/photo.jpg' });
    expect(opened.retentionUntil.getFullYear()).toBe(2033);
  });

  it('keeps the order they were pinned in', async () => {
    mocks.pinned = ['b', 'a'];
    mocks.patients = [row('a', 'Alpha'), row('b', 'Bravo')];
    render(<PinnedPatientsWidget onNavigate={() => {}} />);
    await screen.findByText('Bravo, Ada');
    expect(screen.getAllByText(/, Ada$/).map((el) => el.textContent)).toEqual(['Bravo, Ada', 'Alpha, Ada']);
  });
});
