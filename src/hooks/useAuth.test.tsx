// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import type { ReactNode } from 'react';

/**
 * signIn()'s job is to pass a 2FA requirement through to the caller as data,
 * never as a session. `/auth/login` can now return
 * `{ requiresTwoFactor, pendingToken }` instead of a session, and this hook
 * stands between that response and Auth.tsx's code step. Adapted from
 * origin/main c59789b8 (#103) for the live API adapter, plus "remember me"
 * carried through the code step.
 */

const signInWithPassword = vi.fn();
const signUpMock = vi.fn().mockResolvedValue({ error: null });
const verifyTwoFactorMock = vi.fn();
const getSession = vi.fn().mockResolvedValue({ data: { session: null } });
const onAuthStateChange = vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: () => {} } } });

vi.mock('@/lib/api/client', () => ({
  api: {
    auth: {
      getSession,
      onAuthStateChange,
      signInWithPassword,
      signUp: signUpMock,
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
    await act(async () => { outcome = await result.current.signIn('doc@example.test', 'pw', true); });

    expect(outcome!.error).toBeNull();
    expect(outcome!.requiresTwoFactor).toBeUndefined();
    expect(signInWithPassword).toHaveBeenCalledWith({ email: 'doc@example.test', password: 'pw', remember: true });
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

  it('verifyTwoFactor forwards the pending token, code and remember choice', async () => {
    verifyTwoFactorMock.mockResolvedValue({ data: { session: { access_token: 't', user: {} } }, error: null });

    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.verifyTwoFactor('pending-abc', '123456', true); });

    expect(verifyTwoFactorMock).toHaveBeenCalledWith({ pendingToken: 'pending-abc', code: '123456', remember: true });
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

it('passes practice setting and approval acknowledgement to registration metadata', async () => {
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { await result.current.signUp('synthetic@example.test', 'Synthetic123!', {
    fullName: 'Synthetic Doctor', country: 'CA', region: 'ON', licensingAuthority: 'CPSO',
    licenseNumber: 'SYN123', specialty: 'Family medicine', practiceSetting: 'institution_agent', privacyOfficerApproval: true,
  }); });
  expect(signUpMock).toHaveBeenCalledWith(expect.objectContaining({ options: expect.objectContaining({ data: expect.objectContaining({
    practice_setting: 'institution_agent', privacy_officer_approval: true,
  }) }) }));
});
