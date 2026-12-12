import { createContext, useContext, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from './useAuth';
import { api } from '@/lib/api/client';
import { currentMembership, type MembershipRow } from '@/lib/practice';
import { jurisdictionOf } from '@/lib/jurisdiction';

interface Practice {
  id: string;
  name: string;
  country: string;
  role: MembershipRow['role'];
}

const Context = createContext<{ practice: Practice | null; loading: boolean; failed: boolean; refresh: () => Promise<unknown> }>({
  practice: null, loading: false, failed: false, refresh: async () => undefined,
});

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
  return <Context.Provider value={{ practice: query.data ?? null, loading: query.isLoading, failed: query.isError, refresh: query.refetch }}>{children}</Context.Provider>;
}

export function usePracticeJurisdiction() {
  const context = useContext(Context);
  const jurisdiction = jurisdictionOf(context.practice?.country);
  return { ...context, jurisdiction, code: jurisdiction.code };
}
