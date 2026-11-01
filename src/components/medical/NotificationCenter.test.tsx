// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NotificationCenter } from './NotificationCenter';
const state = vi.hoisted(() => ({ fail: false, dismissFail: false }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'doctor-1' } }) }));
vi.mock('@/lib/api/client', () => ({ api: { from: () => {
  let update = false;
  const query = {
    select: () => query, eq: () => query, order: () => query, limit: () => query,
    update: () => { update = true; return query; },
    then: (resolve: (value: unknown) => void) => Promise.resolve({
      error: (update ? state.dismissFail : state.fail) ? { message: 'Unavailable' } : null,
      data: [{ id: 'a1', title: 'Synthetic reminder', severity: 'info', created_at: '2026-11-01T12:00:00Z' }],
    }).then(resolve),
  }; return query;
} } }));
afterEach(() => { cleanup(); state.fail = false; state.dismissFail = false; });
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
});
