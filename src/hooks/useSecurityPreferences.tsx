import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { usePracticeJurisdiction } from './usePracticeJurisdiction';
import { useAuth } from './useAuth';

/**
 * Per-clinician security preferences held on `profiles`.
 *
 * Both settings are read by two components: the settings screen that edits
 * them, and the app shell that acts on the session timeout. They share one
 * store, below, rather than each holding a copy. With a copy each, saving a
 * shorter timeout updated the settings screen's copy and not the shell's, so
 * the timer that actually signs a clinician out kept the old value until the
 * next reload — while the screen said the new one was in force.
 */

/** Used when a clinician has expressed no preference. Matches the old hardcoded value. */
export const DEFAULT_SESSION_TIMEOUT_MINUTES = 30;

export const SESSION_TIMEOUT_BOUNDS = { min: 5, max: 120 } as const;
export const AUDIO_RETENTION_BOUNDS = { min: 1, max: 3650 } as const;

export interface SecurityPreferences {
  /** Idle minutes before automatic logout, already defaulted. */
  sessionTimeoutMinutes: number;
  /** Days to keep encounter recordings. null means keep indefinitely. */
  encounterAudioRetentionDays: number | null;
  /** True until the first read completes, so callers can avoid acting on a default. */
  loading: boolean;
}

interface Snapshot extends SecurityPreferences {
  hasTimeoutPreference?: boolean;
  /** Whose preferences these are; null before anyone has asked. */
  userId: string | null;
}

const UNLOADED: SecurityPreferences = {
  sessionTimeoutMinutes: DEFAULT_SESSION_TIMEOUT_MINUTES,
  encounterAudioRetentionDays: null,
  loading: true,
};

let snapshot: Snapshot = { ...UNLOADED, userId: null };
const listeners = new Set<() => void>();

function publish(next: Snapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => snapshot;

/** Reads the row once per signed-in clinician; later callers share the result. */
function load(userId: string): void {
  if (snapshot.userId === userId) return;
  publish({ ...UNLOADED, userId });

  void (async () => {
    // A read that fails outright keeps the defaults rather than rejecting with
    // nobody to catch it: the idle sign-out still runs, at the default timeout.
    const { data } = await Promise.resolve()
      .then(() => supabase
        .from('profiles')
        .select('session_timeout_minutes, encounter_audio_retention_days')
        .eq('user_id', userId)
        .maybeSingle())
      .catch(() => ({ data: null }));

    // Somebody else signed in while this was in flight.
    if (snapshot.userId !== userId) return;
    publish({
      userId,
      hasTimeoutPreference: data?.session_timeout_minutes != null,
      sessionTimeoutMinutes: data?.session_timeout_minutes ?? DEFAULT_SESSION_TIMEOUT_MINUTES,
      encounterAudioRetentionDays: data?.encounter_audio_retention_days ?? null,
      loading: false,
    });
  })();
}

/** Forgets what was read, so the next caller reads again. For tests. */
export function resetSecurityPreferences(): void {
  publish({ ...UNLOADED, userId: null });
}

export function useSecurityPreferences() {
  const { user } = useAuth();
  // Depended on by identity, a caller that rebuilt its user object each render
  // would refetch in a loop. The id is what actually selects the row.
  const userId = user?.id;
  const { code } = usePracticeJurisdiction();
  const current = useSyncExternalStore(subscribe, getSnapshot);

  useEffect(() => {
    if (userId) load(userId);
  }, [userId]);

  /**
   * Writes one preference and reflects it everywhere on success.
   *
   * The store is updated only after the write lands. Updating first would
   * show a saved value that is not saved — the failure this whole screen was
   * guilty of.
   */
  const save = useCallback(
    async (patch: Partial<Pick<SecurityPreferences, 'sessionTimeoutMinutes' | 'encounterAudioRetentionDays'>>) => {
      if (!userId) return { error: new Error('Not signed in') };

      const row: Record<string, number | null> = {};
      if ('sessionTimeoutMinutes' in patch) {
        row.session_timeout_minutes = patch.sessionTimeoutMinutes ?? null;
      }
      if ('encounterAudioRetentionDays' in patch) {
        row.encounter_audio_retention_days = patch.encounterAudioRetentionDays ?? null;
      }

      const { error } = await supabase.from('profiles').update(row).eq('user_id', userId);
      if (error) return { error };

      if (snapshot.userId === userId) publish({ ...snapshot, ...patch, hasTimeoutPreference: patch.sessionTimeoutMinutes !== undefined || snapshot.hasTimeoutPreference });
      return { error: null };
    },
    [userId],
  );

  // Another clinician's values, or none yet: loading until this one's arrive.
  const mine = userId && current.userId === userId ? current : null;
  return {
    sessionTimeoutMinutes: mine?.hasTimeoutPreference ? mine.sessionTimeoutMinutes : code === 'US' ? 15 : DEFAULT_SESSION_TIMEOUT_MINUTES,
    encounterAudioRetentionDays: mine?.encounterAudioRetentionDays ?? null,
    loading: userId ? (mine?.loading ?? true) : false,
    save,
  };
}
