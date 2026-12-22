// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { signOut, preferences } = vi.hoisted(() => ({
  signOut: vi.fn(async () => undefined),
  preferences: { sessionTimeoutMinutes: 5, encounterAudioRetentionDays: null, loading: false },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'staff-1', email: 'desk@example.test' }, signOut }) }));
vi.mock('@/hooks/useSecurityPreferences', () => ({ useSecurityPreferences: () => preferences }));
import { IdleSignOut } from './IdleSignOut';
import { unsavedWork } from '@/lib/unsavedWork';

const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  signOut.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('signing an idle account out of the front desk and the console', () => {
  it('warns two minutes before the account’s own timeout, then signs out', async () => {
    render(<IdleSignOut />);
    await act(async () => { vi.advanceTimersByTime(3 * MINUTE - 1000); });
    expect(screen.queryByText('Session Timeout Warning')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(screen.getByText('Session Timeout Warning')).toBeTruthy();
    expect(signOut).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(2 * MINUTE); });
    expect(signOut).toHaveBeenCalledTimes(1);
    // So the sign-in page can say why.
    expect(signOut).toHaveBeenCalledWith('idle');
  });

  it('says when something on the screen would be lost, and not when the server has it', async () => {
    const lost = 'Something on this screen has not been saved. It will be lost when you are signed out.';
    let kept = false;
    const forget = unsavedWork.register({ dirty: () => true, save: async () => true, discard: async () => {}, kept: () => kept });
    try {
      render(<IdleSignOut />);
      await act(async () => { vi.advanceTimersByTime(3 * MINUTE + 1000); });
      expect(screen.getByRole('alertdialog').textContent).toContain(lost);
      kept = true;
      await act(async () => { vi.advanceTimersByTime(1000); });
      expect(screen.getByRole('alertdialog').textContent).not.toContain(lost);
    } finally { forget(); }
  });

  it('keeps the account signed in when they choose to continue', async () => {
    render(<IdleSignOut />);
    await act(async () => { vi.advanceTimersByTime(3 * MINUTE + 1000); });
    await act(async () => { screen.getByRole('button', { name: 'Continue Session' }).click(); });
    await act(async () => { vi.advanceTimersByTime(2 * MINUTE + 1000); });
    expect(signOut).not.toHaveBeenCalled();
    expect(screen.queryByText('Session Timeout Warning')).toBeNull();
  });
});
