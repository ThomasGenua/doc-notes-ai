// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

const state = vi.hoisted(() => ({
  rows: [] as Array<{ note_id: string | null; duration_ms: number | null; created_at: string }>,
  error: false,
  filters: [] as Array<[string, unknown]>,
  table: '',
}));

vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (table: string) => {
  state.table = table;
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => { state.filters.push([column, value]); return query; },
    gte: (column: string, value: unknown) => { state.filters.push([column, value]); return query; },
    order: () => query,
    limit: () => query,
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve(resolve({ data: state.error ? null : state.rows, error: state.error ? { message: 'Failed' } : null })),
  };
  return query;
} } }));

import { ReviewTimeSummary } from './ReviewTimeSummary';

beforeEach(() => { state.rows = []; state.error = false; state.filters = []; state.table = ''; });
afterEach(cleanup);

describe('the weekly review-time card', () => {
  it('reports notes signed and measured review time, and says it is not time saved', async () => {
    state.rows = [
      { note_id: 'a', duration_ms: 4 * 60_000, created_at: '2026-10-20T14:00:00Z' },
      { note_id: 'b', duration_ms: 2 * 60_000, created_at: '2026-10-20T15:00:00Z' },
      { note_id: 'c', duration_ms: null, created_at: '2026-10-20T16:00:00Z' },
    ];
    render(<ReviewTimeSummary />);
    await screen.findByText('3 notes signed');
    expect(screen.getByText('Typical review: 3 min per note (median); 6 min in all.')).toBeTruthy();
    expect(screen.getByText('Review time was not recorded for 1 note.')).toBeTruthy();
    expect(screen.getByText(/not an estimate of time saved/)).toBeTruthy();
    // Only this clinician's approvals in the window: the row policy scopes the
    // read, and the query asks for approvals only, from seven days back.
    expect(state.table).toBe('pilot_metric_events');
    expect(state.filters).toContainEqual(['event', 'note_approved']);
    const since = state.filters.find(([column]) => column === 'created_at')?.[1] as string;
    expect(Date.now() - Date.parse(since)).toBeGreaterThan(6.9 * 24 * 60 * 60 * 1000);
    expect(Date.now() - Date.parse(since)).toBeLessThan(7.1 * 24 * 60 * 60 * 1000);
  });

  it('says under a minute rather than rounding a short review up', async () => {
    state.rows = [{ note_id: 'a', duration_ms: 40_000, created_at: '2026-10-20T14:00:00Z' }];
    render(<ReviewTimeSummary />);
    await screen.findByText('1 note signed');
    expect(screen.getByText('Typical review: under a minute per note (median); under a minute in all.')).toBeTruthy();
  });

  it('shows nothing before a note is signed, and nothing rather than zero when the read fails', async () => {
    const { container, unmount } = render(<ReviewTimeSummary />);
    await waitFor(() => expect(state.table).toBe('pilot_metric_events'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.textContent).toBe('');
    unmount();

    state.error = true;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failed = render(<ReviewTimeSummary />);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(failed.container.textContent).toBe('');
  });
});
