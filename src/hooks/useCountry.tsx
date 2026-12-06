import { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useOptionalAuth } from '@/hooks/useAuth';
import { usePracticeJurisdiction } from './usePracticeJurisdiction';
import { REGIONAL_CONFIGS, type Country, type RegionalConfig } from '@/lib/regionalConfigs';

export type { Country, RegionalConfig } from '@/lib/regionalConfigs';
interface CountryContextType {
  country: Country;
  setCountry: (country: Country) => void;
  config: RegionalConfig;
  allConfigs: typeof REGIONAL_CONFIGS;
}

const CountryContext = createContext<CountryContextType | undefined>(undefined);

const STORAGE_KEY = 'selected_country';

/** The countries profiles.country can hold (its CHECK); 'EU' is display-only. */
const PROFILE_COUNTRIES: readonly Country[] = ['US', 'CA'];

function isCountry(value: unknown): value is Country {
  return typeof value === 'string' && value in REGIONAL_CONFIGS;
}

/**
 * This browser's last choice, else Canada. The fallback was 'US', which is how
 * a Canadian clinic's fresh workstation came up in pounds and mg/dL.
 */
function storedCountry(): Country {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return isCountry(stored) ? stored : 'CA';
  } catch {
    return 'CA';
  }
}

function remember(country: Country): void {
  try {
    localStorage.setItem(STORAGE_KEY, country);
  } catch {
    // Storage disabled: the choice still holds for this page.
  }
}

/**
 * The clinician's country: display units, formats and coding labels.
 *
 * The profile is the record and this browser keeps a copy. The sidebar
 * selector used to write only the copy, and the next sign-in overwrote it from
 * the profile — so a change never survived, and the profile it lost to had
 * been set by a sign-up write that always failed. Now a choice is saved to the
 * profile too (for the countries the profile can hold), and the profile is
 * read once per sign-in rather than on every render.
 */
export function CountryProvider({ children }: { children: ReactNode }) {
  const [country, setCountryState] = useState<Country>(storedCountry);
  const userId = useOptionalAuth()?.user?.id;

  const { practice } = usePracticeJurisdiction();
  // A clinician may override the US unit defaults on this workstation.
  const usPreferenceKey = userId && practice?.country === 'US' ? 'us-display:' + userId + ':' + practice.id : null;
  const [choice, setChoice] = useState<{ key: string; country: Country } | null>(null);
  let displayCountry = country;
  if (usPreferenceKey) {
    let stored: string | null = null;
    try { stored = localStorage.getItem(usPreferenceKey); } catch { /* Storage is optional. */ }
    displayCountry = choice?.key === usPreferenceKey ? choice.country : isCountry(stored) ? stored : 'US';
  }

  const setCountry = useCallback(
    (next: Country) => {
      if (usPreferenceKey) {
        setChoice({ key: usPreferenceKey, country: next });
        try { localStorage.setItem(usPreferenceKey, next); } catch { /* Keep the in-memory preference. */ }
        return;
      }
      setCountryState(next);
      remember(next);
      if (userId && PROFILE_COUNTRIES.includes(next)) {
        void supabase
          .from('profiles')
          .update({ country: next })
          .eq('user_id', userId)
          .then(({ error }) => {
            if (error) console.error('Could not save country to profile:', error);
          });
      }
    },
    [userId, usPreferenceKey],
  );

  // Adopt the profile's country once per signed-in clinician.
  const syncedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!userId || syncedFor.current === userId) return;
    syncedFor.current = userId;
    void supabase
      .from('profiles')
      .select('country')
      .eq('user_id', userId)
      .maybeSingle()
      .then(({ data }) => {
        if (isCountry(data?.country)) {
          setCountryState(data.country);
          remember(data.country);
        }
      });
  }, [userId]);

  return (
    <CountryContext.Provider
      value={{
        country: displayCountry,
        setCountry,
        config: REGIONAL_CONFIGS[displayCountry],
        allConfigs: REGIONAL_CONFIGS,
      }}
    >
      {children}
    </CountryContext.Provider>
  );
}

export function useCountry() {
  const context = useContext(CountryContext);
  if (context === undefined) {
    throw new Error('useCountry must be used within a CountryProvider');
  }
  return context;
}
