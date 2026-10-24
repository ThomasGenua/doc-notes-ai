// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GlobalSearch } from './GlobalSearch';

const calls: Array<{ table: string; column: string; pattern: string; archived: boolean }> = [];

function builder(table: string) {
  const state = { column: '', pattern: '', archived: false };
  const self: Record<string, unknown> = {};
  const chain = () => self;
  self.select = chain;
  self.eq = chain;
  self.gte = chain;
  self.limit = chain;
  self.is = () => {
    const last = calls.filter((call) => call.table === table).at(-1);
    if (last) last.archived = true;
    return self;
  };
  self.ilike = (column: string, pattern: string) => {
    state.column = column;
    state.pattern = pattern;
    calls.push({ table, column, pattern, archived: state.archived });
    return self;
  };
  self.then = (resolve: (value: { data: unknown[]; error: null }) => unknown) => {
    const row = table === 'patients' && state.column === 'last_name'
      ? [{ id: 'pat-1', first_name: 'Ada', last_name: 'Okoye', phone: '555', created_at: '2026-01-02T00:00:00Z' }]
      : [];
    return Promise.resolve(resolve({ data: row, error: null }));
  };
  return self;
}

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'phys-1' } }),
}));

vi.mock('@/lib/savedSearches', () => ({
  loadSavedSearches: async () => [],
  saveSearch: async () => {},
  removeSavedSearch: async () => {},
  importLegacySavedSearches: async () => {},
}));

vi.mock('@/lib/api/client', () => ({
  api: { from: (table: string) => builder(table) },
}));

beforeEach(() => {
  calls.length = 0;
  localStorage.clear();
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

afterEach(() => {
  cleanup();
});

async function typeQuery(value: string) {
  const input = screen.getByPlaceholderText(/Search charts, notes, and schedule/i);
  fireEvent.input(input, { target: { value } });
  fireEvent.change(input, { target: { value } });
}

describe('global search', () => {
  it('does not query for a one-character or wildcard-only search', async () => {
    const onNavigate = vi.fn();
    render(<GlobalSearch onNavigate={onNavigate} open onOpenChange={() => {}} />);
    await typeQuery('%');
    await typeQuery('a');
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(calls).toEqual([]);
  });

  it('opens the chart for a name, with wildcards escaped', async () => {
    const onNavigate = vi.fn();
    render(<GlobalSearch onNavigate={onNavigate} open onOpenChange={() => {}} />);
    await typeQuery('100%');
    await waitFor(() => {
      expect(calls).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ table: 'patients', pattern: '%100\\%%', archived: true }),
        ]),
      );
    });

    calls.length = 0;
    await typeQuery('Okoye');
    expect(await screen.findByText('Ada Okoye')).toBeTruthy();
    fireEvent.click(screen.getByText('Ada Okoye'));
    expect(onNavigate).toHaveBeenCalledWith('patient-detail', 'pat-1');
  });
});
