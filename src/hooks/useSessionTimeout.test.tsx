// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

/**
 * The idle sign-out: that it happens, and that it does not happen to a
 * clinician who is recording or working in another tab.
 *
 * It counted only this tab's mouse, keys, scroll and touch. A hands-free
 * recording is none of those, and signing out revokes the refresh cookie all
 * tabs share — so a long visit was cut off mid-recording, and a forgotten tab
 * signed the clinician out of the one they were using.
 */

const signOut = vi.fn(async () => {});
const USER = { id: 'phys-1' };
vi.mock('./useAuth', () => ({ useAuth: () => ({ user: USER, signOut }) }));

const { useSessionTimeout } = await import('./useSessionTimeout');
const { holdSessionActive } = await import('@/lib/sessionActivity');

const MINUTE = 60_000;

beforeEach(() => {
  signOut.mockClear();
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useSessionTimeout', () => {
  it('warns, then signs an idle clinician out', async () => {
    // The warning used to re-arm the timers the moment it appeared (the
    // listener effect depended on it), so the sign-out never came.
    const { result } = renderHook(() => useSessionTimeout({ timeoutMinutes: 10, warningMinutes: 2 }));

    await act(async () => { vi.advanceTimersByTime(8 * MINUTE + 1000); });
    expect(result.current.showWarning).toBe(true);
    expect(signOut).not.toHaveBeenCalled();

    await act(async () => { vi.advanceTimersByTime(2 * MINUTE); });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith('idle');
  });

  it('counts input as activity', async () => {
    renderHook(() => useSessionTimeout({ timeoutMinutes: 10, warningMinutes: 2 }));

    await act(async () => { vi.advanceTimersByTime(7 * MINUTE); });
    await act(async () => { document.dispatchEvent(new Event('keydown')); });
    await act(async () => { vi.advanceTimersByTime(7 * MINUTE); });

    expect(signOut).not.toHaveBeenCalled();
  });

  it('does not sign out while a recording holds the session', async () => {
    renderHook(() => useSessionTimeout({ timeoutMinutes: 10, warningMinutes: 2 }));

    const release = holdSessionActive();
    await act(async () => { vi.advanceTimersByTime(45 * MINUTE); });
    expect(signOut).not.toHaveBeenCalled();

    // Once the recording stops, the ordinary timeout applies from there.
    release();
    await act(async () => { vi.advanceTimersByTime(10 * MINUTE + 1000); });
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("lets the warning's own sign-out button sign out even during a recording", async () => {
    const { result } = renderHook(() => useSessionTimeout({ timeoutMinutes: 10, warningMinutes: 2 }));
    const release = holdSessionActive();
    await act(async () => { await result.current.logout(); });
    expect(signOut).toHaveBeenCalledTimes(1);
    // Asked for, so not reported as the timeout's doing.
    expect(signOut).toHaveBeenCalledWith();
    release();
  });
});
