import { useState, useEffect, useCallback, useSyncExternalStore } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

interface SetupResult {
  success: boolean;
  secret?: string;
  otpauthUrl?: string;
  error?: string;
  /** The server's error code, so a caller can say it in the clinician's language. */
  code?: string;
}

interface VerifyResult {
  success: boolean;
  backupCodes?: string[];
  error?: string;
  code?: string;
}

/** The server's code from a thrown ApiError, when it sent one. */
function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Whether two-factor is on, shared by every caller.
 *
 * Each caller used to hold its own copy: the security screen, the setup
 * dialog, the disable dialog and the dashboard nudge. The server turns 2FA on
 * at the verify step, but the screen refreshed only from the setup dialog's
 * final button — so closing the dialog on the backup-codes step left it
 * saying 2FA was off while it was on, with a switch that offered to enrol
 * again. One store, refreshed whenever a dialog closes, and every caller sees
 * the same answer.
 *
 * `enabled: null` is "could not ask". A failed status request used to read as
 * Disabled, which on a security screen is the more dangerous wrong answer.
 */
interface StatusSnapshot {
  userId: string | null;
  enabled: boolean | null;
  loading: boolean;
}

let status: StatusSnapshot = { userId: null, enabled: null, loading: true };
const listeners = new Set<() => void>();

function publish(next: StatusSnapshot): void {
  status = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getStatus = () => status;

async function loadStatus(userId: string): Promise<void> {
  publish({ userId, enabled: status.userId === userId ? status.enabled : null, loading: true });
  const { data, error } = await supabase.functions.invoke('two-factor-auth', {
    body: { action: 'status' },
  });
  if (status.userId !== userId) return;
  if (error || typeof data?.enabled !== 'boolean') {
    console.error('Error fetching 2FA status:', error);
    publish({ userId, enabled: null, loading: false });
    return;
  }
  publish({ userId, enabled: data.enabled, loading: false });
}

/** Forgets the shared status. For tests. */
export function resetTwoFactorStatus(): void {
  publish({ userId: null, enabled: null, loading: true });
}

export function useTwoFactorAuth() {
  const { user, session } = useAuth();
  const userId = user?.id;
  const hasSession = Boolean(session);
  const shared = useSyncExternalStore(subscribe, getStatus);
  const [isProcessing, setIsProcessing] = useState(false);

  const fetchStatus = useCallback(async () => {
    if (!userId || !hasSession) return;
    await loadStatus(userId);
  }, [userId, hasSession]);

  // Once per clinician; later callers share the answer. A dialog closing asks
  // again through refetchStatus.
  useEffect(() => {
    if (userId && hasSession && status.userId !== userId) void loadStatus(userId);
  }, [userId, hasSession]);

  const mine = userId && shared.userId === userId ? shared : null;
  const signedIn = Boolean(userId && hasSession);

  // Start 2FA setup - returns secret and QR code URL
  const startSetup = async (): Promise<SetupResult> => {
    if (!session) return { success: false, error: 'Not authenticated' };
    
    setIsProcessing(true);
    try {
      const { data, error } = await supabase.functions.invoke('two-factor-auth', {
        body: { action: 'setup' },
      });

      if (error) throw error;
      
      return {
        success: true,
        secret: data.secret,
        otpauthUrl: data.otpauthUrl,
      };
    } catch (error) {
      console.error('Error starting 2FA setup:', error);
      return { success: false, error: error.message || 'Failed to start setup', code: codeOf(error) };
    } finally {
      setIsProcessing(false);
    }
  };

  // Verify setup code and enable 2FA
  const verifySetup = async (code: string): Promise<VerifyResult> => {
    if (!session) return { success: false, error: 'Not authenticated' };
    
    setIsProcessing(true);
    try {
      const { data, error } = await supabase.functions.invoke('two-factor-auth', {
        body: { action: 'verify-setup', code },
      });

      if (error) throw error;
      
      if (data.success) {
        if (userId) publish({ userId, enabled: true, loading: false });
        return {
          success: true,
          backupCodes: data.backupCodes,
        };
      }
      
      return { success: false, error: data.error || 'Verification failed' };
    } catch (error) {
      console.error('Error verifying 2FA setup:', error);
      return { success: false, error: error.message || 'Verification failed' };
    } finally {
      setIsProcessing(false);
    }
  };

  // Verify 2FA code (for login)
  const verifyCode = async (code: string): Promise<VerifyResult> => {
    if (!session) return { success: false, error: 'Not authenticated' };
    
    setIsProcessing(true);
    try {
      const { data, error } = await supabase.functions.invoke('two-factor-auth', {
        body: { action: 'verify', code },
      });

      if (error) throw error;
      
      return { success: data.success, error: data.error };
    } catch (error) {
      console.error('Error verifying 2FA code:', error);
      return { success: false, error: error.message || 'Verification failed' };
    } finally {
      setIsProcessing(false);
    }
  };

  // Disable 2FA
  const disable = async (code: string): Promise<VerifyResult> => {
    if (!session) return { success: false, error: 'Not authenticated' };
    
    setIsProcessing(true);
    try {
      const { data, error } = await supabase.functions.invoke('two-factor-auth', {
        body: { action: 'disable', code },
      });

      if (error) throw error;
      
      if (data.success) {
        if (userId) publish({ userId, enabled: false, loading: false });
        return { success: true };
      }
      
      return { success: false, error: data.error || 'Failed to disable 2FA' };
    } catch (error) {
      console.error('Error disabling 2FA:', error);
      return { success: false, error: error.message || 'Failed to disable 2FA', code: codeOf(error) };
    } finally {
      setIsProcessing(false);
    }
  };

  // Regenerate backup codes
  const regenerateBackupCodes = async (code: string): Promise<VerifyResult> => {
    if (!session) return { success: false, error: 'Not authenticated' };
    
    setIsProcessing(true);
    try {
      const { data, error } = await supabase.functions.invoke('two-factor-auth', {
        body: { action: 'regenerate-backup', code },
      });

      if (error) throw error;
      
      return {
        success: data.success,
        backupCodes: data.backupCodes,
        error: data.error,
      };
    } catch (error) {
      console.error('Error regenerating backup codes:', error);
      return { success: false, error: error.message || 'Failed to regenerate codes', code: codeOf(error) };
    } finally {
      setIsProcessing(false);
    }
  };

  return {
    isEnabled: mine?.enabled === true,
    isLoading: signedIn ? (mine?.loading ?? true) : false,
    /** The status request failed: neither on nor off is known. */
    isStatusUnknown: signedIn && mine !== null && !mine.loading && mine.enabled === null,
    isProcessing,
    startSetup,
    verifySetup,
    verifyCode,
    disable,
    regenerateBackupCodes,
    refetchStatus: fetchStatus,
  };
}
