import { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useOptionalAuth } from '@/hooks/useAuth';
import { usePracticeJurisdiction } from './usePracticeJurisdiction';
import { REGIONAL_CONFIGS, type Country, type RegionalConfig } from '@/lib/regionalConfigs';

export type { Country, RegionalConfig } from '@/lib/regionalConfigs';
interface CountryContextType {
  country: Country;
  setCountry: (country: Country, persist?: boolean) => void;
  config: RegionalConfig;
  allConfigs: typeof REGIONAL_CONFIGS;
}
const CountryContext = createContext<CountryContextType | undefined>(undefined);
function valid(value: unknown): value is Country {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(REGIONAL_CONFIGS, value);
}

export function CountryProvider({ children }: { children: ReactNode }) {
  const userId = useOptionalAuth()?.user?.id;
  return <CountrySession key={userId ?? 'guest'} userId={userId}>{children}</CountrySession>;
}

function CountrySession({ children, userId }: { children: ReactNode; userId?: string }) {
  // Signed-in display preferences already live on the user's profile.
  const cacheGuest = !userId;
  const [country, setState] = useState<Country>(() => {
    try { const cached = cacheGuest && localStorage.getItem('selected_country'); if (valid(cached)) return cached; } catch { /* optional browser cache */ }
    return 'CA';
  });
  const remember = useCallback((value: Country) => {
    setState(value);
    try { if (cacheGuest) localStorage.setItem('selected_country', value); } catch { /* optional browser cache */ }
  }, [cacheGuest]);
  const { practice } = usePracticeJurisdiction();
  // A clinician may override the US unit defaults on this workstation.
  const usPreferenceKey = userId && practice?.country === 'US' ? 'us-display:' + userId + ':' + practice.id : null;
  const [choice, setChoice] = useState<{ key: string; country: Country } | null>(null);
  let displayCountry = country;
  if (usPreferenceKey) {
    let stored: string | null = null;
    try { stored = localStorage.getItem(usPreferenceKey); } catch { /* Storage is optional. */ }
    displayCountry = choice?.key === usPreferenceKey ? choice.country : valid(stored) ? stored : 'US';
  }

  const changed = useRef(false);
  const setCountry = useCallback((next: Country, persist = true) => {
    if (usPreferenceKey) {
      setChoice({ key: usPreferenceKey, country: next });
      try { localStorage.setItem(usPreferenceKey, next); } catch { /* Keep the in-memory preference. */ }
      return;
    }
    changed.current = true;
    remember(next);
    if (userId && persist && next !== 'EU') {
      void supabase.from('profiles').update({ country: next }).eq('user_id', userId).then(({error}) => {
        if (error) console.error('Could not save display country', error);
        else window.dispatchEvent(new Event('workspace-region-changed'));
      });
    }
  }, [userId, remember, usPreferenceKey]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void supabase.from('profiles').select('country').eq('user_id', userId).maybeSingle().then(({data}) => {
      if (active && !changed.current && valid(data?.country)) remember(data.country);
    });
    return () => { active = false; };
  }, [userId, remember]);

  return <CountryContext.Provider value={{ country: displayCountry, setCountry, config: REGIONAL_CONFIGS[displayCountry], allConfigs: REGIONAL_CONFIGS }}>{children}</CountryContext.Provider>;
}

export function useCountry() {
  const context = useContext(CountryContext);
  if (!context) throw new Error('useCountry must be used within a CountryProvider');
  return context;
}
