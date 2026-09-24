// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

/**
 * Whether two-factor is on, as every screen that asks sees it.
 *
 * A failed status request read as "Disabled" — on the security screen, the
 * dangerous wrong answer — and each caller kept its own copy, so the screen
 * could say "off" while the server had just turned it on at the setup
 * dialog's verify step.
 */

const invoke = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { functions: { invoke } },
}));

const USER = { id: 'phys-1' };
const SESSION = { access_token: 't' };
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: USER, session: SESSION }) }));

const { useTwoFactorAuth, resetTwoFactorStatus } = await import('./useTwoFactorAuth');

beforeEach(() => {
  resetTwoFactorStatus();
  invoke.mockReset();
});

describe('useTwoFactorAuth status', () => {
  it('reports an unknown status as unknown, not as disabled', async () => {
    invoke.mockResolvedValue({ data: null, error: { message: 'Network error' } });

    const { result } = renderHook(() => useTwoFactorAuth());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.isStatusUnknown).toBe(true);
    expect(result.current.isEnabled).toBe(false);
  });

  it('shares one answer between callers, and a refresh reaches all of them', async () => {
    invoke.mockResolvedValueOnce({ data: { enabled: false }, error: null });
    const screen = renderHook(() => useTwoFactorAuth());
    const nudge = renderHook(() => useTwoFactorAuth());
    await waitFor(() => expect(screen.result.current.isLoading).toBe(false));
    expect(nudge.result.current.isEnabled).toBe(false);
    expect(invoke).toHaveBeenCalledTimes(1);

    // The dialog closed after the server turned 2FA on.
    invoke.mockResolvedValueOnce({ data: { enabled: true }, error: null });
    await act(async () => { await screen.result.current.refetchStatus(); });

    expect(screen.result.current.isEnabled).toBe(true);
    expect(nudge.result.current.isEnabled).toBe(true);
  });

  it('marks 2FA on as soon as the verify step succeeds', async () => {
    invoke.mockResolvedValueOnce({ data: { enabled: false }, error: null });
    const { result } = renderHook(() => useTwoFactorAuth());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    invoke.mockResolvedValueOnce({ data: { success: true, backupCodes: ['AAAA-BBBB'] }, error: null });
    await act(async () => { await result.current.verifySetup('123456'); });

    expect(result.current.isEnabled).toBe(true);
  });

  it('passes the server code through, so a refusal can be said in the clinician language', async () => {
    invoke.mockResolvedValueOnce({ data: { enabled: true }, error: null });
    const { result } = renderHook(() => useTwoFactorAuth());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    invoke.mockResolvedValueOnce({
      data: null,
      error: { message: 'Two-factor authentication is already on.', code: 'two_factor_already_enabled', status: 409 },
    });
    let outcome: Awaited<ReturnType<typeof result.current.startSetup>> | undefined;
    await act(async () => { outcome = await result.current.startSetup(); });

    expect(outcome?.success).toBe(false);
    expect(outcome?.code).toBe('two_factor_already_enabled');
  });
});
