// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const practice = vi.hoisted(() => ({ code: 'CA' }));
vi.mock('./usePracticeJurisdiction', () => ({ usePracticeJurisdiction: () => practice }));
const maybeSingle = vi.fn();
const update = vi.fn();

vi.mock('@/lib/api/client', () => ({
  api: {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle }) }),
      update: (row: unknown) => ({ eq: () => update(row) }),
    }),
  },
}));

// Stable across renders, as the real useAuth is — it holds the user in state.
const USER = { id: 'phys-1' };
vi.mock('./useAuth', () => ({ useAuth: () => ({ user: USER }) }));

const { useSecurityPreferences, resetSecurityPreferences, DEFAULT_SESSION_TIMEOUT_MINUTES } =
  await import('./useSecurityPreferences');

beforeEach(() => {
  practice.code = "CA";
  resetSecurityPreferences();
  maybeSingle.mockReset();
  update.mockReset();
  update.mockResolvedValue({ error: null });
});

describe('useSecurityPreferences', () => {
  it('defaults a US practice to fifteen minutes while respecting an explicit setting', async () => {
    practice.code = 'US';
    maybeSingle.mockResolvedValue({data:{session_timeout_minutes:null}});
    const {result} = renderHook(()=>useSecurityPreferences());
    await waitFor(()=>expect(result.current.loading).toBe(false));
    expect(result.current.sessionTimeoutMinutes).toBe(15);
    await act(async()=>{await result.current.save({sessionTimeoutMinutes:30});});
    expect(result.current.sessionTimeoutMinutes).toBe(30);
  });

  it('reads stored preferences', async () => {
    maybeSingle.mockResolvedValue({
      data: { session_timeout_minutes: 10, encounter_audio_retention_days: 90 },
    });

    const { result } = renderHook(() => useSecurityPreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.sessionTimeoutMinutes).toBe(10);
    expect(result.current.encounterAudioRetentionDays).toBe(90);
  });

  it('falls back to the application default when no preference is stored', async () => {
    // NULL means "use the default", not "no timeout". Reading it as the latter
    // would leave a workstation signed in indefinitely.
    maybeSingle.mockResolvedValue({
      data: { session_timeout_minutes: null, encounter_audio_retention_days: null },
    });

    const { result } = renderHook(() => useSecurityPreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.sessionTimeoutMinutes).toBe(DEFAULT_SESSION_TIMEOUT_MINUTES);
    expect(result.current.encounterAudioRetentionDays).toBeNull();
  });

  it('defaults when the profile row is missing entirely', async () => {
    maybeSingle.mockResolvedValue({ data: null });
    const { result } = renderHook(() => useSecurityPreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.sessionTimeoutMinutes).toBe(DEFAULT_SESSION_TIMEOUT_MINUTES);
  });

  it('writes only the preference being changed', async () => {
    maybeSingle.mockResolvedValue({
      data: { session_timeout_minutes: 30, encounter_audio_retention_days: 90 },
    });
    const { result } = renderHook(() => useSecurityPreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.save({ sessionTimeoutMinutes: 15 }); });

    expect(update).toHaveBeenCalledWith({ session_timeout_minutes: 15 });
    expect(result.current.sessionTimeoutMinutes).toBe(15);
    expect(result.current.encounterAudioRetentionDays).toBe(90);
  });

  it('sends an explicit null when retention is cleared', async () => {
    maybeSingle.mockResolvedValue({ data: { encounter_audio_retention_days: 90 } });
    const { result } = renderHook(() => useSecurityPreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => { await result.current.save({ encounterAudioRetentionDays: null }); });

    expect(update).toHaveBeenCalledWith({ encounter_audio_retention_days: null });
  });

  it('puts a saved timeout in force for every caller at once, not at the next reload', async () => {
    // The settings screen and the app shell each held their own copy. Saving
    // updated the screen's, and the shell's timer — the one that signs a
    // clinician out — kept the old value while the toast said the new one was
    // in force.
    maybeSingle.mockResolvedValue({ data: { session_timeout_minutes: 30 } });
    const shell = renderHook(() => useSecurityPreferences());
    const screen = renderHook(() => useSecurityPreferences());
    await waitFor(() => expect(shell.result.current.loading).toBe(false));
    await waitFor(() => expect(screen.result.current.loading).toBe(false));

    await act(async () => { await screen.result.current.save({ sessionTimeoutMinutes: 10 }); });

    expect(shell.result.current.sessionTimeoutMinutes).toBe(10);
    // One read for both.
    expect(maybeSingle).toHaveBeenCalledTimes(1);
  });

  it('does not report a value as saved when the write failed', async () => {
    // The whole reason this screen was rewritten: it confirmed actions it had
    // not performed. Local state must follow the database, not lead it.
    maybeSingle.mockResolvedValue({ data: { session_timeout_minutes: 30 } });
    update.mockResolvedValue({ error: { message: 'denied' } });

    const { result } = renderHook(() => useSecurityPreferences());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let outcome: { error: unknown } | undefined;
    await act(async () => { outcome = await result.current.save({ sessionTimeoutMinutes: 5 }); });

    expect(outcome!.error).toBeTruthy();
    expect(result.current.sessionTimeoutMinutes).toBe(30);
  });
});
