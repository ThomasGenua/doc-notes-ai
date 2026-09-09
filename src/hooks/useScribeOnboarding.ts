import { useQuery } from '@tanstack/react-query';
import { useAuth } from './useAuth';
import { useDemoMode } from './useDemoMode';
import { supabase } from '@/integrations/supabase/client';
import { readScribeSetup } from '@/lib/scribeOnboarding';

export function useScribeOnboarding() {
  const { user } = useAuth();
  const { isDemoMode } = useDemoMode();
  return useQuery({
    queryKey: ['scribe-onboarding', user?.id],
    enabled: !!user && !isDemoMode,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await supabase.from('onboarding_progress')
        .select('completed').eq('user_id', user!.id).maybeSingle();
      if (error) throw new Error(error.message);
      return readScribeSetup(data?.completed);
    },
  });
}
