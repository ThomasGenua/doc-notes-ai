import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { api } from '@/lib/api/client';
import { useOptionalAuth } from '@/hooks/useAuth';

export type Country = 'CA' | 'GB' | 'US';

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
    codingSystem: 'OHIP diagnostic and physician fee codes (Ontario)',
    currency: 'CAD',
    currencySymbol: '$',
    dateFormat: 'YYYY-MM-DD',
  },
  GB: {
    country: 'GB',
    label: 'United Kingdom',
    flag: '🇬🇧',
    glucoseUnit: 'mmol/L',
    cholesterolUnit: 'mmol/L',
    weightUnit: 'kg',
    heightUnit: 'cm',
    temperatureUnit: '°C',
    drugDatabase: 'NHS dm+d / MHRA',
    billingSystem: 'NHS / private practice',
    codingSystem: 'SNOMED CT / ICD-10',
    currency: 'GBP',
    currencySymbol: '£',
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
    const stored = localStorage.getItem('selected_country');
    return stored === 'CA' || stored === 'GB' || stored === 'US' ? stored : 'CA';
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
      api
        .from('profiles')
        .select('country')
        .eq('user_id', userId)
        .single()
        .then(({ data }) => {
          if (data?.country && ['CA', 'GB', 'US'].includes(data.country)) {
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

export { REGIONAL_CONFIGS };
