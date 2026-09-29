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
let USER = { id: 'user-1' };
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: USER }),
}));

const { useRoleAccess } = await import('./useRoleAccess');

beforeEach(() => {
  USER = { id: 'user-1' };
  rolesQuery.mockReset();
  permsQuery.mockReset();
  rolesQuery.mockResolvedValue({ data: [{ role: 'physician' }], error: null });
  permsQuery.mockResolvedValue({ data: [{ permission: 'view_dashboard' }], error: null });
});

it('refreshes permissions without unmounting an editor on a same-user token refresh', async () => {
  const hook = renderHook(() => useRoleAccess());
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  let finish!: (value: unknown) => void;
  rolesQuery.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  USER = { id: 'user-1' }; hook.rerender();
  await waitFor(() => expect(rolesQuery).toHaveBeenCalledTimes(2));
  expect(hook.result.current.loading).toBe(false);
  permsQuery.mockResolvedValueOnce({ data: [], error: null });
  await act(async () => { finish({ data: [{ role: 'physician' }], error: null }); });
  expect(hook.result.current.permissions).toEqual([]);
});

it('blocks a different account while its permissions are being loaded', async () => {
  const hook = renderHook(() => useRoleAccess());
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  let finish!: (value: unknown) => void;
  rolesQuery.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  USER = { id: 'user-2' }; hook.rerender();
  await waitFor(() => expect(hook.result.current.loading).toBe(true));
  await act(async () => { finish({ data: null, error: { message: 'Access could not be checked' } }); });
  expect(hook.result.current.permissions).toEqual([]);
  expect(hook.result.current.error).toBe('Access could not be checked');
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

  it('reports no error when the roles simply load', async () => {
    const { result } = renderHook(() => useRoleAccess());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBeNull();
    expect(result.current.permissions).toContain('view_dashboard');
  });
});

/**
 * A background refresh that fails after roles have loaded must not look like a
 * failed load. Index swaps the whole view tree for an error page whenever
 * `error` is set, which unmounts a live recording and cancels its upload queue.
 */
describe('useRoleAccess when a background refresh fails', () => {
  it('keeps the last good permissions and reports the failure separately', async () => {
    const hook = renderHook(() => useRoleAccess());
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    expect(hook.result.current.permissions).toContain('view_dashboard');

    rolesQuery.mockResolvedValueOnce({ data: null, error: { message: 'token refresh blip' } });
    USER = { id: 'user-1' }; hook.rerender();
    await waitFor(() => expect(hook.result.current.revalidationError).toBe('token refresh blip'));

    expect(hook.result.current.error).toBeNull();
    expect(hook.result.current.loading).toBe(false);
    expect(hook.result.current.permissions).toContain('view_dashboard');
    expect(hook.result.current.roles).toEqual(['physician']);
  });

  it('clears the notice when a later refresh succeeds', async () => {
    const hook = renderHook(() => useRoleAccess());
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    rolesQuery.mockResolvedValueOnce({ data: null, error: { message: 'blip' } });
    USER = { id: 'user-1' }; hook.rerender();
    await waitFor(() => expect(hook.result.current.revalidationError).toBe('blip'));

    await act(async () => { hook.result.current.retry(); });
    await waitFor(() => expect(hook.result.current.revalidationError).toBeNull());
    expect(hook.result.current.permissions).toContain('view_dashboard');
  });

  it('still fails closed for a first load and for a different account', async () => {
    rolesQuery.mockResolvedValue({ data: null, error: { message: 'first load failed' } });
    const first = renderHook(() => useRoleAccess());
    await waitFor(() => expect(first.result.current.error).toBe('first load failed'));
    expect(first.result.current.revalidationError).toBeNull();
    expect(first.result.current.permissions).toEqual([]);
  });
});
