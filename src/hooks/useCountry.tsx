import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

export type Country = 'US' | 'CA' | 'EU';

export interface RegionalConfig {
  country: Country;
  label: string;
  flag: string;
  glucoseUnit: string;
  cholesterolUnit: string;
  weightUnit: string;
  heightUnit: string;
  temperatureUnit: string;
  drugDatabase: string;
  billingSystem: string;
  codingSystem: string;
  currency: string;
  currencySymbol: string;
  dateFormat: string;
}

const REGIONAL_CONFIGS: Record<Country, RegionalConfig> = {
  US: {
    country: 'US',
    label: 'United States',
    flag: '🇺🇸',
    glucoseUnit: 'mg/dL',
    cholesterolUnit: 'mg/dL',
    weightUnit: 'lbs',
    heightUnit: 'in',
    temperatureUnit: '°F',
    drugDatabase: 'FDA/NDC',
    billingSystem: 'CMS-1500 / EDI 837',
    codingSystem: 'CPT / ICD-10-CM',
    currency: 'USD',
    currencySymbol: '$',
    dateFormat: 'MM/DD/YYYY',
  },
  CA: {
    country: 'CA',
    label: 'Canada',
    flag: '🇨🇦',
    glucoseUnit: 'mmol/L',
    cholesterolUnit: 'mmol/L',
    weightUnit: 'kg',
    heightUnit: 'cm',
    temperatureUnit: '°C',
    drugDatabase: 'Health Canada/DIN',
    billingSystem: 'Provincial Fee Codes',
    codingSystem: 'CCI / ICD-10-CA',
    currency: 'CAD',
    currencySymbol: '$',
    dateFormat: 'YYYY-MM-DD',
  },
  EU: {
    country: 'EU',
    label: 'European Union',
    flag: '🇪🇺',
    glucoseUnit: 'mmol/L',
    cholesterolUnit: 'mmol/L',
    weightUnit: 'kg',
    heightUnit: 'cm',
    temperatureUnit: '°C',
    drugDatabase: 'EMA/ATC',
    billingSystem: 'DRG / Tariff-based',
    codingSystem: 'ICD-10 / SNOMED CT',
    currency: 'EUR',
    currencySymbol: '€',
    dateFormat: 'DD/MM/YYYY',
  },
};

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
      {children}
    </CountryContext.Provider>
  );
}

/**
 * Inner component that syncs country from user profile when authenticated.
 * Separated to avoid conditional hook calls.
 */
function CountryAuthSync({ setCountry }: { setCountry: (c: Country) => void }) {
  const { user } = useAuth();

  useEffect(() => {
    if (user) {
      supabase
        .from('profiles')
        .select('country')
        .eq('user_id', user.id)
        .single()
        .then(({ data }) => {
          if (data?.country && ['US', 'CA', 'EU'].includes(data.country)) {
            setCountry(data.country as Country);
          }
        });
    }
  }, [user?.id, setCountry]);

  return null;
}

  return (
    <CountryContext.Provider
      value={{
        country,
        setCountry,
        config: REGIONAL_CONFIGS[country],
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

export { REGIONAL_CONFIGS };
