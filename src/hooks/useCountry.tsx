import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useOptionalAuth } from '@/hooks/useAuth';
import { REGIONAL_CONFIGS, type Country, type RegionalConfig } from '@/lib/regionalConfigs';

export type { Country, RegionalConfig } from '@/lib/regionalConfigs';
interface CountryContextType {
  country: Country;
  setCountry: (country: Country) => void;
  config: RegionalConfig;
  allConfigs: typeof REGIONAL_CONFIGS;
}

const CountryContext = createContext<CountryContextType | undefined>(undefined);

export function CountryProvider({ children }: { children: ReactNode }) {
  const [country, setCountryState] = useState<Country>(() => {
    return (localStorage.getItem('selected_country') as Country) || 'US';
  });

  const setCountry = (newCountry: Country) => {
    setCountryState(newCountry);
    localStorage.setItem('selected_country', newCountry);
  };

  return (
    <CountryContext.Provider
      value={{
        country,
        setCountry,
        config: REGIONAL_CONFIGS[country],
        allConfigs: REGIONAL_CONFIGS,
      }}
    >
      <CountryAuthSync setCountry={setCountry} />
      {children}
    </CountryContext.Provider>
  );
}

function CountryAuthSync({ setCountry }: { setCountry: (c: Country) => void }) {
  // Tolerates rendering outside AuthProvider (HMR, provider reordering)
  // without the try/catch that made the hook call conditional.
  const userId = useOptionalAuth()?.user?.id;

  useEffect(() => {
    if (userId) {
      supabase
        .from('profiles')
        .select('country')
        .eq('user_id', userId)
        .single()
        .then(({ data }) => {
          if (data?.country && ['US', 'CA', 'EU'].includes(data.country)) {
            setCountry(data.country as Country);
          }
        });
    }
  }, [userId, setCountry]);

  return null;
}

export function useCountry() {
  const context = useContext(CountryContext);
  if (context === undefined) {
    throw new Error('useCountry must be used within a CountryProvider');
  }
  return context;
}
