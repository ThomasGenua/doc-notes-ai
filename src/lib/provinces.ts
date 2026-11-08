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
 * Suggested default codes per province, from the published schedules:
 * - ON: OHIP K738 (referring e-consult), K040 (group counselling).
 * - AB: SOMB 03.01R (physician-to-physician e-consultation, referring).
 * - QC: RAMQ 15894 (omnipraticien communication with a specialist via eConsult).
 * BC group visits are 13763–13781 (in person) / 13783–13810 (virtual), chosen
 * by group size and time, so there is no single code to pre-fill.
 * A province or service missing here has no default: the clinician enters one.
 */
const PROVINCIAL_CODES: Partial<Record<ProvinceCode, Partial<Record<BillableService, string>>>> = {
  ON: { econsult: 'K738', group_visit: 'K040' },
  AB: { econsult: '03.01R' },
  QC: { econsult: '15894' },
};

/** Suggested default code. US uses CPT; Canada uses the province's own schedule. */
export function defaultBillingCode(service: BillableService, country: string, province?: string | null): string {
  if (country === 'US') return service === 'econsult' ? '99446' : '99078';
  return PROVINCIAL_CODES[province as ProvinceCode]?.[service] ?? '';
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
  if (province === 'AB' && service === 'econsult') {
    return 'AHCIP suggestion: 03.01R (referring physician e-consult). Confirm against the current Schedule of Medical Benefits.';
  }
  if (province === 'QC' && service === 'econsult') {
    return 'RAMQ suggestion: 15894 (communication with a specialist via eConsult). Confirm against the current RAMQ manual.';
  }
  if (province === 'BC' && service === 'group_visit') {
    return 'MSP group medical visit codes: 13763–13781 in person, 13783–13810 virtual or hybrid, by group size and time. Enter the one that applies.';
  }
  return `Enter the ${p ? p.plan : 'provincial'} fee code for this service.`;
}
