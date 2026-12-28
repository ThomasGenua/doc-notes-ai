/**
 * Canadian provinces/territories (and a US fallback) with the licensing body
 * and default fee codes a clinician sees. Defaults are editable suggestions,
 * never auto-submitted; the clinician confirms the code before billing.
 */
import { inEnglish, type Translate } from './uiMessages';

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

// Ontario public product references only; a listed DIN is never a patient eligibility determination.
export const ONTARIO_FORMULARY = 'https://www.formulary.health.gov.on.ca/formulary/';
export const ONTARIO_EAP = 'https://www.ontario.ca/page/exceptional-access-program';
export function ontarioFormularyLinks(din: string, criteriaGroup?: string | null) {
  return {
    product: /^\d{8}$/.test(din) ? ONTARIO_FORMULARY + 'detail.xhtml?drugId=' + din : ONTARIO_FORMULARY,
    criteria: criteriaGroup && /^\d{9}$/.test(criteriaGroup) ? ONTARIO_FORMULARY + 'limitedUseNotes.xhtml?pcg9Id=' + criteriaGroup : null,
  };
}

// Billing permissions follow the active clinic, independent of display preferences or sign-in location.
export function isOntarioPractice(country?: string, subdivision?: string | null): boolean {
  return country === 'CA' && ['on', 'ontario', 'ca-on'].includes(subdivision?.trim().toLowerCase() ?? '');
}

export function findProvince(code: string | null | undefined): Province | undefined {
  return PROVINCES.find((p) => p.code === code);
}

/** Label for the license field in setup. */
export function licenseLabel(country: string, province?: string | null, ui: Translate = inEnglish): string {
  if (country === 'GB') return ui('GMC registration number (optional)');
  if (country === 'US') return ui('State medical license (optional)');
  const p = findProvince(province);
  return p ? ui('{college} registration number (optional)', { college: p.college }) : ui('Provincial college registration (optional)');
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
  if (country !== 'CA') return '';
  return PROVINCIAL_CODES[province as ProvinceCode]?.[service] ?? '';
}

export function billingCodeHint(service: BillableService, country: string, province?: string | null): string {
  if (country === 'US') {
    return service === 'econsult'
      ? 'CPT codes for interprofessional e-consults: 99446–99449, 99451–99452.'
      : 'Check the CPT code your payer accepts for group education visits.';
  }
  if (country !== 'CA') return 'Use the code required by your practice.';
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

/** A fee schedule entry, as far as choosing a suggested code needs it. */
export interface ScheduleEntry {
  cpt_code: string;
  service_key: string | null;
  payer_id: string | null;
  effective_date: string | null;
  termination_date: string | null;
}

/**
 * The code a doctor marked in their own fee schedule as the one to suggest for
 * a service, or '' when none is marked or in effect on `today` (YYYY-MM-DD).
 * An entry for all payers wins over a payer-specific one; among those, the one
 * that took effect most recently.
 */
export function scheduleBillingCode(entries: readonly ScheduleEntry[], service: BillableService, today: string): string {
  const active = entries.filter((e) => e.service_key === service && e.cpt_code.trim()
    && (!e.effective_date || e.effective_date <= today) && (!e.termination_date || e.termination_date >= today));
  active.sort((a, b) => Number(a.payer_id != null) - Number(b.payer_id != null)
    || (b.effective_date ?? '').localeCompare(a.effective_date ?? ''));
  return active[0]?.cpt_code.trim() ?? '';
}

/**
 * The code to pre-fill: the doctor's own marked code first (it is their
 * deliberate choice, e.g. a specialist's code instead of the referring one),
 * then the province's published default, else '' for the doctor to enter.
 */
export function suggestedBillingCode(service: BillableService, country: string, province: string | null | undefined, entries: readonly ScheduleEntry[], today: string): string {
  return scheduleBillingCode(entries, service, today) || defaultBillingCode(service, country, province);
}

/** How a lab requisition is paid. Ontario's form asks for one of these. */
export type RequisitionPayment = 'insured' | 'uninsured' | 'wsib';

export interface LabRequisitionRule {
  /** The requisition form labs in the province expect, when one is standard province-wide. */
  formName: string | null;
  /** The orderer must mark how the requisition is paid before it leaves. */
  paymentChoice: boolean;
  /** Payment options to offer, in order. Empty when `paymentChoice` is false. */
  payments: RequisitionPayment[];
}

/**
 * What a lab requisition needs in the clinic's province.
 * - ON: labs expect the Ministry's Laboratory Requisition (form 4422-84), which
 *   is marked OHIP/insured, third party/uninsured, or WSIB.
 * - BC: the Standard Outpatient Laboratory Requisition.
 * Elsewhere there is no single province-wide form: the clinician uses the one
 * their lab accepts. Nothing here decides coverage; the clinician marks it.
 */
export function labRequisitionRule(country: string | null | undefined, province: string | null | undefined): LabRequisitionRule {
  if (country === 'US') return { formName: null, paymentChoice: false, payments: [] };
  if (province === 'ON') {
    return { formName: 'Ontario Laboratory Requisition (form 4422-84)', paymentChoice: true, payments: ['insured', 'uninsured', 'wsib'] };
  }
  if (province === 'BC') return { formName: 'BC Standard Outpatient Laboratory Requisition', paymentChoice: false, payments: [] };
  return { formName: null, paymentChoice: false, payments: [] };
}

/** The payment boxes on Ontario's form, in its English and French wording. */
export const ONTARIO_PAYMENT_LABELS = { insured: 'OHIP/Insured', uninsured: 'Third Party/Uninsured', wsib: 'WSIB' } as const;
const ONTARIO_PAYMENT_LABELS_FR = { insured: 'OHIP/Assuré', uninsured: 'Tiers/Non assuré', wsib: 'CSPAAT' } as const;

/** Label for a payment choice, in the words of the province's form. */
export function requisitionPaymentLabel(payment: RequisitionPayment, province: string | null | undefined, language: 'en' | 'fr' = 'en'): string {
  if (province === 'ON') return (language === 'fr' ? ONTARIO_PAYMENT_LABELS_FR : ONTARIO_PAYMENT_LABELS)[payment];
  if (payment === 'wsib') return language === 'fr' ? 'Accident du travail' : 'Workers’ compensation';
  const plan = findProvince(province)?.plan;
  if (language === 'fr') return payment === 'insured' ? (plan ? `${plan}/Assuré` : 'Assuré') : 'Non assuré';
  return payment === 'insured' ? (plan ? `${plan}/Insured` : 'Insured') : 'Uninsured';
}

/**
 * A coverage reminder for a test, or null. Ontario insures some tests only for
 * listed indications; the clinician decides and marks the requisition. This
 * never marks it for them.
 * - Vitamin D (25-hydroxy): OHIP-insured only for osteopenia, osteoporosis,
 *   rickets, malabsorption syndromes, renal disease, or medicines that affect
 *   vitamin D metabolism (delisted for screening since December 2010).
 * - Total PSA: insured for known or suspected prostate cancer; screening is uninsured.
 */
export const LAB_COVERAGE_NOTES = {
  on_vitamin_d: 'Ontario: OHIP covers vitamin D testing only for osteopenia, osteoporosis, rickets, malabsorption, renal disease, or medicines that affect vitamin D. Otherwise it is uninsured and the patient pays.',
  on_psa: 'Ontario: OHIP covers PSA for known or suspected prostate cancer. Screening PSA is uninsured and the patient pays.',
} as const;
export type LabCoverageNote = keyof typeof LAB_COVERAGE_NOTES;

export function labCoverageNote(country: string | null | undefined, province: string | null | undefined, testName: string): LabCoverageNote | null {
  if (country === 'US' || province !== 'ON') return null;
  if (/vitamin\s*d|25[\s-]*(oh|hydroxy)/i.test(testName)) return 'on_vitamin_d';
  if (/\bpsa\b|prostate[\s-]*specific/i.test(testName)) return 'on_psa';
  return null;
}

/** The clinician's province from account metadata, normalised through the list above.
 *  Unknown, missing or lowercase values fall back to the default rather than
 *  becoming a server-side 400. */
export function provinceFromUser(
  user: { user_metadata?: Record<string, unknown> | null } | null | undefined,
): ProvinceCode {
  const raw = user?.user_metadata?.province;
  const code = typeof raw === 'string' ? raw.trim().toUpperCase() : null;
  return findProvince(code)?.code ?? DEFAULT_PROVINCE;
}

/** Look up a clinician-entered code in the effective Ontario schedule. A
 * service with a variable price has no automatic amount. */
export function ontarioLineRate(
  fees: readonly { code: string; unitCents?: number }[],
  code: string,
  units: number,
): number | null {
  const rate = fees.find((f) => f.code === code)?.unitCents;
  if (
    rate == null ||
    !Number.isSafeInteger(rate) ||
    rate < 0 ||
    !Number.isInteger(units) ||
    units < 1 ||
    units > 99
  )
    return null;
  return rate * units;
}

// Review a historical service against the clinic's dated, verified terms.
// A missing observation window is always reported as incomplete.
export type OntarioHistoryTerms = {
  unitCents?: number;
  maxUnits?: number;
  minutesPerUnit?: number;
  requiresAny?: string[];
  excludes?: string[];
  frequency?: { days: number; maxUnits: number };
};
export function reviewOntarioHistory(
  terms: OntarioHistoryTerms,
  service: { units: number; minutes: number | null; billed: number },
  peers: { has: (key: string) => boolean },
  recentUnits: number,
  coveredDays: number,
) {
  const flags: ('rate'|'units'|'duration'|'companion'|'conflict'|'history'|'frequency')[] = [];
  if (terms.unitCents && terms.unitCents * service.units !== service.billed) flags.push('rate');
  if (terms.maxUnits && service.units > terms.maxUnits) flags.push('units');
  if (terms.minutesPerUnit && (service.minutes == null || service.minutes < terms.minutesPerUnit * service.units)) flags.push('duration');
  if (terms.requiresAny?.length && !terms.requiresAny.some(c => peers.has(c))) flags.push('companion');
  if (terms.excludes?.some(c => peers.has(c))) flags.push('conflict');
  if (terms.frequency) {
    if (recentUnits > terms.frequency.maxUnits) flags.push('frequency');
    else if (coveredDays < terms.frequency.days) flags.push('history');
  }
  return flags;
}
