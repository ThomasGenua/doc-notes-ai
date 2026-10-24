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
const signUpMock = vi.fn();
const from = vi.fn();
const getSession = vi.fn().mockResolvedValue({ data: { session: null } });
const onAuthStateChange = vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: () => {} } } });

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: {
      getSession,
      onAuthStateChange,
      signInWithPassword,
      signUp: signUpMock,
      verifyTwoFactor: verifyTwoFactorMock,
    },
    from,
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
  it('does not end initial loading on a transient null snapshot before cookie restoration',async()=>{
    let restore!:(value:unknown)=>void;
    getSession.mockImplementationOnce(()=>new Promise(resolve=>{restore=resolve;}));
    onAuthStateChange.mockImplementationOnce((callback:(event:string,session:unknown)=>void)=>{
      queueMicrotask(()=>callback('SIGNED_OUT',null));
      return {data:{subscription:{unsubscribe:()=>{}}}};
    });
    const {result,unmount}=renderHook(()=>useAuth(),{wrapper});
    await act(async()=>{await Promise.resolve();});expect(result.current.loading).toBe(true);
    await act(async()=>{restore({data:{session:{access_token:'synthetic',user:{id:'owner'}}}});});
    expect(result.current.loading).toBe(false);expect(result.current.user?.id).toBe('owner');unmount();
  });
  it('does not restore a stale initial session after a newer security sign-out',async()=>{
    let restore!:(value:unknown)=>void,listener!:(event:string,session:unknown)=>void;
    getSession.mockImplementationOnce(()=>new Promise(resolve=>{restore=resolve;}));
    onAuthStateChange.mockImplementationOnce((callback:typeof listener)=>{listener=callback;return {data:{subscription:{unsubscribe:()=>{}}}};});
    const {result,unmount}=renderHook(()=>useAuth(),{wrapper});
    act(()=>{listener('SIGNED_IN',{access_token:'synthetic',user:{id:'owner'}});listener('SIGNED_OUT',null);});
    await act(async()=>{restore({data:{session:{access_token:'old',user:{id:'owner'}}}});});
    expect(result.current.user).toBeNull();expect(result.current.loading).toBe(false);unmount();
  });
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

describe('useAuth signUp and sign-out elsewhere', () => {
  it('leaves the country to the server rather than writing a profile without a session', async () => {
    // The profile upsert ran before any session existed, so it always failed
    // and every account fell back to the column default.
    signUpMock.mockResolvedValue({ data: { user: { id: 'new' } }, error: null });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.signUp('doc@example.ca', 'Pass-1234', 'Dr. New', 'CA'); });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });

    expect(signUpMock).toHaveBeenCalledWith(
      expect.objectContaining({ options: expect.objectContaining({ data: { full_name: 'Dr. New', country: 'CA' } }) }),
    );
    expect(from).not.toHaveBeenCalled();
  });

  it("clears this tab's clinical text when another tab signs out", async () => {
    let listener: ((event: string, session: unknown) => void) | undefined;
    onAuthStateChange.mockImplementationOnce((callback: (event: string, session: unknown) => void) => {
      listener = callback;
      return { data: { subscription: { unsubscribe: () => {} } } };
    });
    renderHook(() => useAuth(), { wrapper });

    act(() => listener!('SIGNED_IN', { access_token: 't', user: { id: 'u1' } }));
    sessionStorage.setItem('lovable.evidenceSnippet.cds', 'patient question');
    act(() => listener!('SIGNED_OUT', null));

    expect(sessionStorage.getItem('lovable.evidenceSnippet.cds')).toBeNull();
  });
});
