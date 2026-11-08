/**
 * Canadian provinces/territories (and a US fallback) with the licensing body
 * and default fee codes a clinician sees. Defaults are editable suggestions,
 * never auto-submitted; the clinician confirms the code before billing.
 */
export type ProvinceCode = 'ON' | 'BC' | 'AB' | 'QC' | 'MB' | 'SK' | 'NS' | 'NB' | 'NL' | 'PE' | 'YT' | 'NT' | 'NU';

export interface Province {
  code: ProvinceCode;
  name: string;
  college: string;
  plan: string;
}

export const PROVINCES: Province[] = [
  { code: 'ON', name: 'Ontario', college: 'CPSO', plan: 'OHIP' },
  { code: 'BC', name: 'British Columbia', college: 'CPSBC', plan: 'MSP' },
  { code: 'AB', name: 'Alberta', college: 'CPSA', plan: 'AHCIP' },
  { code: 'QC', name: 'Quebec', college: 'CMQ', plan: 'RAMQ' },
  { code: 'MB', name: 'Manitoba', college: 'CPSM', plan: 'MHSAL' },
  { code: 'SK', name: 'Saskatchewan', college: 'CPSS', plan: 'MSB' },
  { code: 'NS', name: 'Nova Scotia', college: 'CPSNS', plan: 'MSI' },
  { code: 'NB', name: 'New Brunswick', college: 'CPSNB', plan: 'Medicare NB' },
  { code: 'NL', name: 'Newfoundland and Labrador', college: 'CPSNL', plan: 'MCP' },
  { code: 'PE', name: 'Prince Edward Island', college: 'CPSPEI', plan: 'Health PEI' },
  { code: 'YT', name: 'Yukon', college: 'Yukon Medical Council', plan: 'YHCIP' },
  { code: 'NT', name: 'Northwest Territories', college: 'NWT Professional Licensing', plan: 'NWT HSS' },
  { code: 'NU', name: 'Nunavut', college: 'Nunavut Professional Licensing', plan: 'NHIP' },
];

export const DEFAULT_PROVINCE: ProvinceCode = 'ON';

export function findProvince(code: string | null | undefined): Province | undefined {
  return PROVINCES.find((p) => p.code === code);
}

/** Label for the license field in setup. */
export function licenseLabel(country: string, province?: string | null): string {
  if (country === 'US') return 'State medical license (optional)';
  const p = findProvince(province);
  return p ? `${p.college} registration number (optional)` : 'Provincial college registration (optional)';
}

export type BillableService = 'econsult' | 'group_visit';

/**
 * Suggested default code. US uses CPT; Ontario uses OHIP schedule codes.
 * Other provinces have no built-in default: the clinician enters their own.
 */
export function defaultBillingCode(service: BillableService, country: string, province?: string | null): string {
  if (country === 'US') return service === 'econsult' ? '99446' : '99078';
  if (province === 'ON') return service === 'econsult' ? 'K738' : 'K040';
  return '';
}

export function billingCodeHint(service: BillableService, country: string, province?: string | null): string {
  if (country === 'US') {
    return service === 'econsult'
      ? 'CPT codes for interprofessional e-consults: 99446–99449, 99451–99452.'
      : 'Check the CPT code your payer accepts for group education visits.';
  }
  const p = findProvince(province);
  if (province === 'ON') {
    return service === 'econsult'
      ? 'OHIP suggestion: K738 (referring physician e-consult). Confirm against the current Schedule of Benefits.'
      : 'OHIP suggestion: K040 (group counselling). Confirm against the current Schedule of Benefits.';
  }
  return `Enter the ${p ? p.plan : 'provincial'} fee code for this service.`;
}
