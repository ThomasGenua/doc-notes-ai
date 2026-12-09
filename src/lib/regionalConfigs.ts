/**
 * Regional units, coding systems and formats, and the types that describe them.
 *
 * Split out of hooks/useCountry.tsx because react-refresh/only-export-components
 * flags a plain constant exported from a file that also exports a component:
 * Fast Refresh can hot-swap the component, but not the constant, so a module
 * exporting both silently stops refreshing correctly. The rule started firing
 * when the plugin was upgraded; the table was always in the wrong place.
 *
 * The provider still owns which country is selected. This is only the data.
 */
export type Country = 'US' | 'CA' | 'GB' | 'EU';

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

export const REGIONAL_CONFIGS: Record<Country, RegionalConfig> = {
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
  GB: {
    country: 'GB', label: 'United Kingdom', flag: '🇬🇧', glucoseUnit: 'mmol/L', cholesterolUnit: 'mmol/L',
    weightUnit: 'kg', heightUnit: 'cm', temperatureUnit: '°C', drugDatabase: 'MHRA',
    billingSystem: 'NHS', codingSystem: 'ICD-10 / SNOMED CT', currency: 'GBP', currencySymbol: '£', dateFormat: 'DD/MM/YYYY',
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
