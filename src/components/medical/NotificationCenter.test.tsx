// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NotificationCenter } from './NotificationCenter';
const state = vi.hoisted(() => ({ fail: false, dismissFail: false, userId: 'doctor-1' as string | null, pending: null as Array<(value: unknown) => void> | null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: state.userId ? { id: state.userId } : null }) }));
vi.mock('@/lib/api/client', () => ({ api: { from: () => {
  let update = false;
  const query = {
    select: () => query, eq: () => query, order: () => query, limit: () => query,
    update: () => { update = true; return query; },
    then: (resolve: (value: unknown) => void) => (!update && state.pending ? new Promise(done => state.pending!.push(done)) : Promise.resolve({
      error: (update ? state.dismissFail : state.fail) ? { message: 'Unavailable' } : null,
      data: [{ id: 'a1', title: 'Synthetic reminder', severity: 'info', created_at: '2026-11-01T12:00:00Z' }],
    })).then(resolve),
  }; return query;
} } }));
afterEach(() => { cleanup(); state.fail = false; state.dismissFail = false; state.userId = 'doctor-1'; state.pending = null; });
describe('notification loading and dismissal', () => {
  it('shows an error and retries instead of claiming an outage means no notifications', async () => {
    state.fail = true; render(<NotificationCenter />);
    expect((await screen.findByRole('alert')).textContent).toContain('could not be loaded');
    expect(screen.queryByText(/all caught up/)).toBeNull();
    state.fail = false; fireEvent.click(screen.getByRole('button', { name: 'Retry notifications' }));
    expect(await screen.findByText('Synthetic reminder')).toBeTruthy();
  });
  it('keeps a notification visible when dismissal fails', async () => {
    state.dismissFail = true; render(<NotificationCenter />);
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect((await screen.findByRole('alert')).textContent).toContain('was not dismissed');
    expect(screen.getByText('Synthetic reminder')).toBeTruthy();
  });
  it('ignores the old account response and does not refetch for an equivalent user object', async () => {
    state.pending = [];
    const view = render(<NotificationCenter />);
    await waitFor(() => expect(state.pending).toHaveLength(1));
    view.rerender(<NotificationCenter />);
    expect(state.pending).toHaveLength(1);
    state.userId = 'doctor-2'; view.rerender(<NotificationCenter />);
    await waitFor(() => expect(state.pending).toHaveLength(2));
    await act(async () => { state.pending![0]({error: {message: 'Old account failure'}, data: null}); });
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => { state.pending![1]({error: null, data: [{id: 'new', title: 'New account reminder', severity: 'info', created_at: '2026-11-01T12:00:00Z'}]}); });
    expect(await screen.findByText('New account reminder')).toBeTruthy();
    state.userId = null; view.rerender(<NotificationCenter />);
    expect(screen.queryByText('New account reminder')).toBeNull();
    expect(state.pending).toHaveLength(2);
  });
});
