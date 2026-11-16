// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

const accessContext = vi.fn();

vi.mock('@/lib/api/client', () => ({
  api: {
    auth: { accessContext },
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
  accessContext.mockReset();
  accessContext.mockResolvedValue({
    data: {
      roles: ['physician'],
      permissions: ['view_dashboard'],
      practiceId: 'practice-1',
      practiceCountry: 'CA',
      platformRole: 'doctor',
      verificationStatus: 'verified',
      verificationDeadline: null,
    },
    error: null,
  });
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
    accessContext.mockResolvedValue({ data: null, error: { message: 'network down' } });
    const { result } = renderHook(() => useRoleAccess());

    await waitFor(() => expect(result.current.loading).toBe(false));
    // The distinction the UI depends on: empty permissions with an error is a
    // loading failure, empty permissions without one is a genuine refusal.
    expect(result.current.error).toBe('network down');
    expect(result.current.permissions).toEqual([]);
  });

  it('stops loading even when the client throws instead of returning an error', async () => {
    accessContext.mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useRoleAccess());

    // Without the finally this never resolves, and Index renders its spinner
    // for the rest of the session.
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('boom');
  });

  it('recovers on retry without a page reload', async () => {
    accessContext.mockResolvedValueOnce({ data: null, error: { message: 'network down' } });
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
