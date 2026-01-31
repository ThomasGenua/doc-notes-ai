import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

export interface LoginHistoryEntry {
  id: string;
  event_type: string;
  ip_address: string | null;
  user_agent: string | null;
  location: string | null;
  created_at: string;
}

export function useLoginHistory() {
  const { user } = useAuth();
  const [history, setHistory] = useState<LoginHistoryEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const fetchHistory = useCallback(async () => {
    if (!user) return;
    
    setIsLoading(true);
    try {
      const { data, error } = await supabase
        .from('login_history')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(20);

      if (error) {
        console.error('Error fetching login history:', error);
      } else {
        setHistory(data || []);
      }
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  const logEvent = useCallback(async (
    eventType: 'login_success' | 'login_failed' | 'logout' | 'password_reset' | 'password_change',
    additionalInfo?: { ip_address?: string; user_agent?: string; location?: string }
  ) => {
    if (!user) return;

    try {
      const { error } = await supabase
        .from('login_history')
        .insert({
          user_id: user.id,
          event_type: eventType,
          ip_address: additionalInfo?.ip_address || null,
          user_agent: additionalInfo?.user_agent || navigator.userAgent,
          location: additionalInfo?.location || null,
        });

      if (error) {
        console.error('Error logging event:', error);
      } else {
        // Refresh history after logging
        fetchHistory();
      }
    } catch (err) {
      console.error('Failed to log event:', err);
    }
  }, [user, fetchHistory]);

  return { history, isLoading, logEvent, refetch: fetchHistory };
}
