import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useDemoMode } from '@/hooks/useDemoMode';
import { fetchSignInHistory, type SignInAttempt } from '@/lib/api/client';

export type { SignInAttempt } from '@/lib/api/client';

/**
 * The account's recent sign-in attempts, as the server recorded them.
 *
 * This used to read a login_history table that only the browser wrote to, and
 * only from the security screen: a sign-in never produced a row, and the one
 * sign-out row it tried to write was written after its own session had been
 * revoked. The list the screen called "the only record of who has signed in"
 * showed none of them. The server records every attempt it judges; this is
 * that record, failures included.
 */
export function useLoginHistory() {
  const { user } = useAuth();
  const { isDemoMode } = useDemoMode();
  const userId = user?.id;
  const [attempts, setAttempts] = useState<SignInAttempt[]>([]);
  const [successfulSignIns, setSuccessfulSignIns] = useState<number | null>(null);
  const [windowDays, setWindowDays] = useState(30);
  const [isLoading, setIsLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const fetchHistory = useCallback(async () => {
    // Demo mode has no account on the server to ask about.
    if (!userId || isDemoMode) return;

    setIsLoading(true);
    const { data, error } = await fetchSignInHistory();
    setIsLoading(false);

    if (error || !data) {
      console.error('Error fetching sign-in history:', error);
      setFailed(true);
      return;
    }
    setFailed(false);
    setAttempts(data.attempts);
    setSuccessfulSignIns(data.successfulSignIns);
    setWindowDays(data.windowDays);
  }, [userId, isDemoMode]);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory]);

  return {
    attempts,
    /** Completed sign-ins in the last `windowDays` days; null until known. */
    successfulSignIns,
    windowDays,
    isLoading,
    /** The history could not be read — not the same as there being none. */
    failed,
    refetch: fetchHistory,
  };
}
