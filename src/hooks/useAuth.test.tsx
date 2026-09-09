// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import type { ReactNode } from 'react';

/**
 * signIn()'s job is to pass a 2FA requirement through to the caller as data,
 * never as a session. Before the server-side fix (see
 * server/src/auth/two-factor-login.test.ts) `/auth/login` always returned a
 * real session; now it can return `{ requiresTwoFactor, pendingToken }`
 * instead, and this hook is the only thing standing between that response and
 * Auth.tsx's render gate. If signIn() ever treated that response as an
 * ordinary success — or, worse, as an error to swallow — the UI would either
 * skip the second factor or lock a legitimate sign-in out entirely.
 */

const signInWithPassword = vi.fn();
const verifyTwoFactorMock = vi.fn();
const getSession = vi.fn().mockResolvedValue({ data: { session: null } });
const onAuthStateChange = vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: () => {} } } });

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: {
      getSession,
      onAuthStateChange,
      signInWithPassword,
      verifyTwoFactor: verifyTwoFactorMock,
    },
  },
}));

const { AuthProvider, useAuth } = await import('./useAuth');

function wrapper({ children }: { children: ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>;
}

beforeEach(() => {
  signInWithPassword.mockReset();
  verifyTwoFactorMock.mockReset();
});

describe('useAuth signIn / verifyTwoFactor', () => {
  it('signs in normally when no second factor is required', async () => {
    signInWithPassword.mockResolvedValue({ data: { session: { access_token: 't', user: {} } }, error: null });

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    let outcome: Awaited<ReturnType<typeof result.current.signIn>>;
    await act(async () => { outcome = await result.current.signIn('doc@example.test', 'pw'); });

    expect(outcome!.error).toBeNull();
    expect(outcome!.requiresTwoFactor).toBeUndefined();
  });

  it('surfaces a 2FA requirement as data, not as an error or a session', async () => {
    signInWithPassword.mockResolvedValue({
      data: { session: null, requiresTwoFactor: true, pendingToken: 'pending-abc' },
      error: null,
    });

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    let outcome: Awaited<ReturnType<typeof result.current.signIn>>;
    await act(async () => { outcome = await result.current.signIn('doc@example.test', 'pw'); });

    expect(outcome!.error).toBeNull();
    expect(outcome!.requiresTwoFactor).toBe(true);
    expect(outcome!.pendingToken).toBe('pending-abc');
    // The whole point: nothing about this response should have produced a
    // signed-in user.
    expect(result.current.user).toBeNull();
  });

  it('still reports a wrong password as an error, not a pending 2FA state', async () => {
    signInWithPassword.mockResolvedValue({
      data: { session: null },
      error: { message: 'Invalid email or password' },
    });

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    let outcome: Awaited<ReturnType<typeof result.current.signIn>>;
    await act(async () => { outcome = await result.current.signIn('doc@example.test', 'wrong'); });

    expect(outcome!.error?.message).toBe('Invalid email or password');
    expect(outcome!.requiresTwoFactor).toBeUndefined();
  });

  it('verifyTwoFactor forwards the pending token and code untouched', async () => {
    verifyTwoFactorMock.mockResolvedValue({ data: { session: { access_token: 't', user: {} } }, error: null });

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.verifyTwoFactor('pending-abc', '123456'); });

    expect(verifyTwoFactorMock).toHaveBeenCalledWith({ pendingToken: 'pending-abc', code: '123456' });
  });

  it('verifyTwoFactor surfaces a wrong-code error', async () => {
    verifyTwoFactorMock.mockResolvedValue({ data: { session: null }, error: { message: 'Invalid or expired code' } });

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    let outcome: Awaited<ReturnType<typeof result.current.verifyTwoFactor>>;
    await act(async () => { outcome = await result.current.verifyTwoFactor('pending-abc', '000000'); });

    expect(outcome!.error?.message).toBe('Invalid or expired code');
  });
});
