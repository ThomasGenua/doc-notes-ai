/**
 * Which country a practice bills in, and what that actually turns on.
 *
 * There was already a country setting — `useCountry`, in localStorage,
 * defaulting to 'US'. It is a **label, not a behaviour**: choosing Canada
 * changes the units and prints the words "Provincial Fee Codes", while the
 * navigation keeps offering MIPS, EDI 837 export, ERA import, CPT code lookup
 * and payer management. A Canadian clinic that sets its country correctly is
 * shown a US revenue-cycle product and told it is configured for Canada.
 *
 * That is worse than having no setting. A screen that is merely irrelevant
 * wastes time; a screen that is irrelevant *while the system claims to be
 * configured for you* invites someone to use it — and the EDI exporter at the
 * end of that path submits claims to US payers with CPT codes.
 *
 * So jurisdiction here decides what exists, not what things are called.
 *
 * CANADA IS THE DEFAULT
 *
 * Not a guess: the landing page says "Built for Canadian family practice", the
 * privacy policy is written around PIPEDA and provincial health-information
 * acts, and the signup form defaults to CA. The previous default of 'US'
 * contradicted every one of those. US remains fully supported — it is a value
 * of this setting, not a fork — so a practice that bills CMS changes one field.
 */

export type JurisdictionCode = 'CA' | 'GB' | 'US';

/**
 * A capability that exists only where it means something.
 *
 * Named for what it is rather than for the screen that uses it, because
 * several screens share one: EDI export, claim scrubbing and ERA import are
 * all the X12 revenue cycle, and a Canadian practice has none of them.
 */
export type JurisdictionModule =
  /** X12 837/835: EDI export, ERA import, payer management, claim scrubbing. */
  | 'x12_revenue_cycle'
  /** CPT/HCPCS procedure coding: superbills, and the CPT tab inside code lookup. */
  | 'cpt_procedure_coding'
  /** CMS quality programmes: MIPS, and the HCC/RAF risk scoring behind them. */
  | 'cms_quality_programs'
  /** Commercial-payer eligibility (270/271) and prior authorisation. */
  | 'commercial_payer_eligibility'
  /** Provincial single-payer fee-code billing (OHIP, MSP, RAMQ, AHCIP …). */
  | 'provincial_fee_codes';

export interface Jurisdiction {
  code: JurisdictionCode;
  label: string;
  currency: 'CAD' | 'GBP' | 'USD';
  /** What a diagnosis is coded in. Canada uses the WHO-derived ICD-10-CA. */
  diagnosisSystem: string;
  /** What a procedure or service is coded in. */
  procedureSystem: string;
  /** The name of the subdivision, because "state" is wrong in Canada. */
  subdivisionLabel: 'Province or territory' | 'Nation' | 'State';
  modules: readonly JurisdictionModule[];
}

export const JURISDICTIONS: Record<JurisdictionCode, Jurisdiction> = {
  CA: {
    code: 'CA',
    label: 'Canada',
    currency: 'CAD',
    diagnosisSystem: 'ICD-10-CA',
    procedureSystem: 'Provincial fee schedule',
    subdivisionLabel: 'Province or territory',
    // No X12, no CPT, no MIPS. Physicians bill their provincial plan, and the
    // fee code is the procedure code — there is no clearinghouse in between and
    // no commercial payer to check eligibility against.
    modules: ['provincial_fee_codes'],
  },
  GB: {
    code: 'GB',
    label: 'United Kingdom',
    currency: 'GBP',
    diagnosisSystem: 'ICD-10',
    procedureSystem: 'SNOMED CT / OPCS-4',
    subdivisionLabel: 'Nation',
    // NHS reimbursement and tariff submission are not part of GPTDoc V1.
    // Do not expose US or Canadian billing modules to a UK practice.
    modules: [],
  },
  US: {
    code: 'US',
    label: 'United States',
    currency: 'USD',
    diagnosisSystem: 'ICD-10-CM',
    procedureSystem: 'CPT / HCPCS',
    subdivisionLabel: 'State',
    modules: [
      'x12_revenue_cycle',
      'cpt_procedure_coding',
      'cms_quality_programs',
      'commercial_payer_eligibility',
    ],
  },
};

/** The default a practice starts with, and what the product says it is for. */
export const DEFAULT_JURISDICTION: JurisdictionCode = 'CA';

export function jurisdictionOf(code: string | null | undefined): Jurisdiction {
  const upper = (code ?? '').toUpperCase();
  return JURISDICTIONS[upper as JurisdictionCode] ?? JURISDICTIONS[DEFAULT_JURISDICTION];
}

export function hasModule(
  code: string | null | undefined,
  module: JurisdictionModule,
): boolean {
  return jurisdictionOf(code).modules.includes(module);
}

/**
 * Which navigation entries a jurisdiction hides.
 *
 * Listed here rather than as a flag on each nav item so the whole set is
 * reviewable in one place — the failure mode being that somebody adds a
 * thirteenth US billing screen and nobody notices it is missing from the list.
 * The keys are ViewType ids from Sidebar.tsx.
 */
const MODULE_VIEWS: Record<JurisdictionModule, readonly string[]> = {
  x12_revenue_cycle: [
    'edi-export',
    'era-import',
    'payer-management',
    'claim-scrubber',
    'denial-workqueue',
    'denial-analytics',
    'claims-management',
    'claims',
  ],
  // `code-lookup` is deliberately not listed here. Diagnosis lookup is
  // available in every jurisdiction (ICD-10-CA for CA, ICD-10 for GB,
  // ICD-10-CM for US); only its CPT tab is gated, and CodeLookupView does
  // that itself with `hasModule(code, 'cpt_procedure_coding')`. Refs #10.
  cpt_procedure_coding: ['superbills'],
  cms_quality_programs: ['mips-dashboard', 'risk-stratification'],
  commercial_payer_eligibility: ['eligibility-check', 'batch-eligibility', 'prior-auth'],
  provincial_fee_codes: ['fee-schedules', 'ohip-claims'],
};

/** True when a view should be shown for this jurisdiction. */
export function viewAvailable(code: string | null | undefined, viewId: string): boolean {
  for (const [module, views] of Object.entries(MODULE_VIEWS) as [
    JurisdictionModule,
    readonly string[],
  ][]) {
    if (views.includes(viewId)) return hasModule(code, module);
  }
  // Not jurisdiction-specific — clinical screens, scheduling, the chart.
  return true;
}

/** Every view hidden for a jurisdiction, for tests and for the settings screen. */
export function hiddenViews(code: string | null | undefined): string[] {
  const jurisdiction = jurisdictionOf(code);
  return (Object.entries(MODULE_VIEWS) as [JurisdictionModule, readonly string[]][])
    .filter(([module]) => !jurisdiction.modules.includes(module))
    .flatMap(([, views]) => [...views]);
}
