// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

const rolesQuery = vi.fn();
const permsQuery = vi.fn();

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => ({
      select: () => ({
        eq: () => (table === 'user_roles' ? rolesQuery() : permsQuery()),
        in: () => permsQuery(),
      }),
    }),
  },
}));

// A stable reference on purpose. The fetch effect keys on the user object,
// so returning a fresh literal per render would re-run it forever and the
// hook would never finish loading — an artifact of the mock, not the hook.
const USER = { id: 'user-1' };
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: USER }),
}));

const { useRoleAccess } = await import('./useRoleAccess');

beforeEach(() => {
  rolesQuery.mockReset();
  permsQuery.mockReset();
  rolesQuery.mockResolvedValue({ data: [{ role: 'physician' }], error: null });
  permsQuery.mockResolvedValue({ data: [{ permission: 'view_dashboard' }], error: null });
});

afterEach(() => cleanup());

/**
 * Both queries here used to discard their error, and neither sat inside a try.
 * The consequences were a false refusal and a permanent spinner, and both look
 * from the outside like the application simply never finished loading — which
 * is how this survived: nothing about it reads as a fault.
 */
describe('useRoleAccess when the role fetch fails', () => {
  it('reports a failure rather than an empty permission set', async () => {
    rolesQuery.mockResolvedValue({ data: null, error: { message: 'network down' } });
    const { result } = renderHook(() => useRoleAccess());

    await waitFor(() => expect(result.current.loading).toBe(false));
    // The distinction the UI depends on: empty permissions with an error is a
    // loading failure, empty permissions without one is a genuine refusal.
    expect(result.current.error).toBe('network down');
    expect(result.current.permissions).toEqual([]);
  });

  it('stops loading even when the client throws instead of returning an error', async () => {
    rolesQuery.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useRoleAccess());

    // Without the finally this never resolves, and Index renders its spinner
    // for the rest of the session.
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('boom');
  });

  it('recovers on retry without a page reload', async () => {
    rolesQuery.mockResolvedValueOnce({ data: null, error: { message: 'network down' } });
    const { result } = renderHook(() => useRoleAccess());
    await waitFor(() => expect(result.current.error).toBe('network down'));

    await act(async () => { result.current.retry(); });

    await waitFor(() => expect(result.current.error).toBeNull());
    expect(result.current.permissions).toContain('view_dashboard');
  });

  it('retries every mounted caller, not only the one that clicked Try again', async () => {
    // Index and Sidebar each call this hook. A local token left the sidebar
    // on the empty set from the failed boot fetch after the main pane recovered.
    rolesQuery
      .mockResolvedValueOnce({ data: null, error: { message: 'network down' } })
      .mockResolvedValueOnce({ data: null, error: { message: 'network down' } });
    const pane = renderHook(() => useRoleAccess());
    const sidebar = renderHook(() => useRoleAccess());
    await waitFor(() => expect(pane.result.current.error).toBe('network down'));
    await waitFor(() => expect(sidebar.result.current.error).toBe('network down'));

    await act(async () => { pane.result.current.retry(); });

    await waitFor(() => expect(pane.result.current.error).toBeNull());
    await waitFor(() => expect(sidebar.result.current.error).toBeNull());
    expect(pane.result.current.permissions).toContain('view_dashboard');
    expect(sidebar.result.current.permissions).toContain('view_dashboard');
  });

  it('reports no error when the roles simply load', async () => {
    const { result } = renderHook(() => useRoleAccess());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBeNull();
    expect(result.current.permissions).toContain('view_dashboard');
  });
});
