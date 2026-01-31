import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

interface TwoFactorStatus {
  enabled: boolean;
  loading: boolean;
}

interface SetupResult {
  success: boolean;
  secret?: string;
  otpauthUrl?: string;
  error?: string;
}

interface VerifyResult {
  success: boolean;
  backupCodes?: string[];
  error?: string;
}

export function useTwoFactorAuth() {
  const { user, session } = useAuth();
  const [status, setStatus] = useState<TwoFactorStatus>({ enabled: false, loading: true });
  const [isProcessing, setIsProcessing] = useState(false);

  // Fetch 2FA status
  const fetchStatus = useCallback(async () => {
    if (!user || !session) {
      setStatus({ enabled: false, loading: false });
      return;
    }

    try {
      const { data, error } = await supabase.functions.invoke('two-factor-auth', {
        body: { action: 'status' },
      });

      if (error) throw error;
      setStatus({ enabled: data.enabled || false, loading: false });
    } catch (error) {
      console.error('Error fetching 2FA status:', error);
      setStatus({ enabled: false, loading: false });
    }
  }, [user, session]);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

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
    } catch (error: any) {
      console.error('Error starting 2FA setup:', error);
      return { success: false, error: error.message || 'Failed to start setup' };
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
        setStatus({ enabled: true, loading: false });
        return {
          success: true,
          backupCodes: data.backupCodes,
        };
      }
      
      return { success: false, error: data.error || 'Verification failed' };
    } catch (error: any) {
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
    } catch (error: any) {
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
        setStatus({ enabled: false, loading: false });
        return { success: true };
      }
      
      return { success: false, error: data.error || 'Failed to disable 2FA' };
    } catch (error: any) {
      console.error('Error disabling 2FA:', error);
      return { success: false, error: error.message || 'Failed to disable 2FA' };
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
    } catch (error: any) {
      console.error('Error regenerating backup codes:', error);
      return { success: false, error: error.message || 'Failed to regenerate codes' };
    } finally {
      setIsProcessing(false);
    }
  };

  return {
    isEnabled: status.enabled,
    isLoading: status.loading,
    isProcessing,
    startSetup,
    verifySetup,
    verifyCode,
    disable,
    regenerateBackupCodes,
    refetchStatus: fetchStatus,
  };
}
