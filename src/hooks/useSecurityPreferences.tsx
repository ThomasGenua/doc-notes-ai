import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from './useAuth';

/**
 * Per-clinician security preferences held on `profiles`.
 *
 * Both settings are read in one place because both are read by two components:
 * the settings screen that edits them, and the app shell that acts on the
 * session timeout. Fetching separately in each would let the two disagree
 * about what is currently in force.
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

export function useSecurityPreferences() {
  const { user } = useAuth();
  // Depended on by identity, a caller that rebuilt its user object each render
  // would refetch in a loop. The id is what actually selects the row.
  const userId = user?.id;
  const [preferences, setPreferences] = useState<SecurityPreferences>({
    sessionTimeoutMinutes: DEFAULT_SESSION_TIMEOUT_MINUTES,
    encounterAudioRetentionDays: null,
    loading: true,
  });

  useEffect(() => {
    if (!userId) {
      setPreferences((p) => ({ ...p, loading: false }));
      return;
    }
    let cancelled = false;

    void (async () => {
      const { data } = await supabase
        .from('profiles')
        .select('session_timeout_minutes, encounter_audio_retention_days')
        .eq('user_id', userId)
        .maybeSingle();

      if (cancelled) return;
      setPreferences({
        sessionTimeoutMinutes: data?.session_timeout_minutes ?? DEFAULT_SESSION_TIMEOUT_MINUTES,
        encounterAudioRetentionDays: data?.encounter_audio_retention_days ?? null,
        loading: false,
      });
    })();

    return () => { cancelled = true; };
  }, [userId]);

  /**
   * Writes one preference and reflects it locally on success.
   *
   * Local state is updated only after the write lands. Updating first would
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

      setPreferences((p) => ({ ...p, ...patch }));
      return { error: null };
    },
    [userId],
  );

  return { ...preferences, save };
}
