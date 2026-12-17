import { createContext, useContext } from 'react';
import type { MembershipRow } from '@/lib/practice';
import { jurisdictionOf } from '@/lib/jurisdiction';

export interface Practice {
  id: string;
  name: string;
  country: string;
  role: MembershipRow['role'];
}

export const PracticeContext = createContext<{ practice: Practice | null; loading: boolean; failed: boolean; refresh: () => Promise<unknown> }>({
  practice: null, loading: false, failed: false, refresh: async () => undefined,
});

export function usePracticeJurisdiction() {
  const context = useContext(PracticeContext);
  const jurisdiction = jurisdictionOf(context.practice?.country);
  return { ...context, jurisdiction, code: jurisdiction.code };
}
