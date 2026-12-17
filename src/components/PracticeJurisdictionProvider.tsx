import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';
import { PracticeContext, type Practice } from '@/hooks/usePracticeJurisdiction';
import { api } from '@/lib/api/client';
import { currentMembership } from '@/lib/practice';

export function PracticeJurisdictionProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id;
  const query = useQuery({
    queryKey: ['practice-jurisdiction', userId],
    enabled: Boolean(userId),
    queryFn: async (): Promise<Practice | null> => {
      const membership = await currentMembership(userId!);
      if (!membership) return null;
      const { data, error } = await api.from('practices').select('id,name,country').eq('id', membership.practice_id).single();
      if (error || !data) throw new Error('Practice settings could not be loaded.');
      return { id: data.id, name: data.name, country: data.country, role: membership.role };
    },
  });
  return <PracticeContext.Provider value={{ practice: query.data ?? null, loading: query.isLoading, failed: query.isError, refresh: query.refetch }}>{children}</PracticeContext.Provider>;
}
