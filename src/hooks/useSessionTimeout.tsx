import { useEffect, useRef, useState, useCallback } from 'react';
import { useAuth } from './useAuth';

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

export function useSessionTimeout({
  timeoutMinutes = IDLE_TIMEOUT_MINUTES,
  warningMinutes = IDLE_WARNING_MINUTES,
}: UseSessionTimeoutOptions = {}) {
  const { user, signOut } = useAuth();
  const [showWarning, setShowWarning] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const warningRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearAllTimers = useCallback(() => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (warningRef.current) clearTimeout(warningRef.current);
    if (countdownRef.current) clearInterval(countdownRef.current);
  }, []);

  const handleLogout = useCallback(async () => {
    clearAllTimers();
    setShowWarning(false);
    await signOut();
  }, [signOut, clearAllTimers]);

  const resetTimer = useCallback(() => {
    if (!user) return;
    
    clearAllTimers();
    setShowWarning(false);

    const warningTime = (timeoutMinutes - warningMinutes) * 60 * 1000;
    const logoutTime = timeoutMinutes * 60 * 1000;

    warningRef.current = setTimeout(() => {
      setShowWarning(true);
      setRemainingSeconds(warningMinutes * 60);
      
      countdownRef.current = setInterval(() => {
        setRemainingSeconds(prev => {
          if (prev <= 1) {
            handleLogout();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }, warningTime);

    timeoutRef.current = setTimeout(handleLogout, logoutTime);
  }, [user, timeoutMinutes, warningMinutes, clearAllTimers, handleLogout]);

  const extendSession = useCallback(() => {
    setShowWarning(false);
    resetTimer();
  }, [resetTimer]);

  useEffect(() => {
    if (!user) {
      clearAllTimers();
      return;
    }

    const events = ['mousedown', 'keydown', 'scroll', 'touchstart'];
    
    const handleActivity = () => {
      if (!showWarning) {
        resetTimer();
      }
    };

    events.forEach(event => {
      document.addEventListener(event, handleActivity, { passive: true });
    });

    resetTimer();

    return () => {
      events.forEach(event => {
        document.removeEventListener(event, handleActivity);
      });
      clearAllTimers();
    };
  }, [user, resetTimer, showWarning, clearAllTimers]);

  return {
    showWarning,
    remainingSeconds,
    extendSession,
    logout: handleLogout,
  };
}
