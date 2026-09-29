import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

export interface SenderProfile {
  fullName: string;
  specialty: string;
  licenceNumber: string;
}

/**
 * Who signs a document: the clinician's own profile. `profile` is null until it
 * has loaded; a failed read is an error, not a blank name, because a letter
 * signed by nobody must not be written.
 */
export function useSenderProfile() {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [profile, setProfile] = useState<SenderProfile | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!userId) return;
    setError(null);
    const { data, error: failure } = await supabase
      .from('profiles')
      .select('full_name, specialty, license_number')
      .eq('user_id', userId)
      .maybeSingle();
    if (failure) {
      setError(failure.message);
      return;
    }
    setProfile({
      fullName: data?.full_name ?? '',
      specialty: data?.specialty ?? '',
      licenceNumber: data?.license_number ?? '',
    });
  }, [userId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { profile, error, reload };
}
