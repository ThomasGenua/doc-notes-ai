import { useEffect, useRef, useState, useCallback } from 'react';
import { useAuth } from './useAuth';
import { isSessionHeld, onActivity, reportActivity } from '@/lib/sessionActivity';

interface UseSessionTimeoutOptions {
  timeoutMinutes?: number;
  warningMinutes?: number;
}

/**
 * The idle policy actually enforced, exported so the security settings page can
 * state it without hardcoding a second copy. Settings used to show an editable
 * box with a Save button that only raised a toast, so the number on screen and
 * the number in force were unrelated by construction.
 */
export const IDLE_TIMEOUT_MINUTES = 30;
export const IDLE_WARNING_MINUTES = 2;

const INPUT_EVENTS = ['mousedown', 'keydown', 'scroll', 'touchstart'] as const;

/**
 * Signs an idle clinician out, after a warning.
 *
 * "Idle" is decided by src/lib/sessionActivity.ts rather than by this tab's
 * input alone: input in any tab counts, and so does a recording in progress.
 * Signing out revokes the refresh cookie every tab shares, so a tab that timed
 * out on its own view of things used to sign the clinician out of the tab they
 * were working in — and a hands-free recording, which is no input at all, was
 * cut off mid-visit.
 */
export function useSessionTimeout({
  timeoutMinutes = IDLE_TIMEOUT_MINUTES,
  warningMinutes = IDLE_WARNING_MINUTES,
}: UseSessionTimeoutOptions = {}) {
  const { user, signOut } = useAuth();
  // By id: the user object is replaced on every token refresh, and a refresh
  // triggered by background polling must not count as the clinician's input.
  const userId = user?.id;
  const [showWarning, setShowWarningState] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  // Read by the activity listener, which is subscribed once rather than again
  // on every change of the warning. Subscribing per change is what used to
  // re-arm the timers the instant the warning appeared, so it never ran out.
  const showWarningRef = useRef(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const warningRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const signOutRef = useRef(signOut);

  useEffect(() => {
    signOutRef.current = signOut;
  }, [signOut]);

  const setShowWarning = useCallback((next: boolean) => {
    showWarningRef.current = next;
    setShowWarningState(next);
  }, []);

  const clearAllTimers = useCallback(() => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (warningRef.current) clearTimeout(warningRef.current);
    if (countdownRef.current) clearInterval(countdownRef.current);
    timeoutRef.current = null;
    warningRef.current = null;
    countdownRef.current = null;
  }, []);

  const resetTimer = useCallback(() => {
    if (!userId) return;

    clearAllTimers();
    setShowWarning(false);

    const warningTime = (timeoutMinutes - warningMinutes) * 60 * 1000;
    const logoutTime = timeoutMinutes * 60 * 1000;
    const deadline = Date.now() + logoutTime;

    warningRef.current = setTimeout(() => {
      // Held open (a recording in this tab): not idle, whatever the input says.
      if (isSessionHeld()) {
        resetTimer();
        return;
      }
      setShowWarning(true);
      setRemainingSeconds(Math.max(0, Math.round((deadline - Date.now()) / 1000)));
      countdownRef.current = setInterval(() => {
        setRemainingSeconds(Math.max(0, Math.round((deadline - Date.now()) / 1000)));
      }, 1000);
    }, warningTime);

    timeoutRef.current = setTimeout(() => {
      if (isSessionHeld()) {
        resetTimer();
        return;
      }
      clearAllTimers();
      setShowWarning(false);
      void signOutRef.current('idle');
    }, logoutTime);
  }, [userId, timeoutMinutes, warningMinutes, clearAllTimers, setShowWarning]);

  const extendSession = useCallback(() => {
    resetTimer();
  }, [resetTimer]);

  /** The warning's "sign out now": asked for, so never deferred by a hold. */
  const logout = useCallback(async () => {
    clearAllTimers();
    setShowWarning(false);
    await signOutRef.current();
  }, [clearAllTimers, setShowWarning]);

  useEffect(() => {
    if (!userId) {
      clearAllTimers();
      return;
    }

    const onInput = () => reportActivity();
    INPUT_EVENTS.forEach((event) => {
      document.addEventListener(event, onInput, { passive: true });
    });

    const unsubscribe = onActivity((source) => {
      // Input in this tab does not dismiss a showing warning by itself — "Stay
      // signed in" does, as it always has. Another tab in use, or a recording,
      // does: signing out here would sign that tab out too.
      if (source === 'local' && showWarningRef.current) return;
      resetTimer();
    });

    resetTimer();

    return () => {
      INPUT_EVENTS.forEach((event) => {
        document.removeEventListener(event, onInput);
      });
      unsubscribe();
      clearAllTimers();
    };
  }, [userId, resetTimer, clearAllTimers]);

  return {
    showWarning,
    remainingSeconds,
    extendSession,
    logout,
  };
}
