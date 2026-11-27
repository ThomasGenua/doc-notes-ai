import { z } from 'zod';

/**
 * Provincial drug-plan reference for research formulary badges.
 *
 * GPTDoc bundles exactly one drug-benefit snapshot: the Ontario Drug Benefit
 * (ODB) release in `server/assets/ontario-formulary.json.gz`. Every other
 * province therefore gets a labelled link-out to its own public source, never
 * an Ontario status and never an implied local coverage decision.
 *
 * `PROVINCIAL_FORMULARIES` is the single place these names and links live.
 * Every URL must be the province's own public formulary page. An entry carries
 * `verified: false` until a human opens the page and confirms it; an unverified
 * or missing URL is exposed as `null`, and the interface says the link is not
 * configured. Do not add a URL from memory: a wrong link reads as coverage.
 * Monograph URLs likewise stay `null` until a human confirms the official
 * source for that jurisdiction.
 *
 * `PROVINCE_CODES` mirrors the frontend `ProvinceCode` union in
 * `src/lib/provinces.ts`; the server package cannot import frontend source.
 */

export const PROVINCE_CODES = [
  'ON', 'BC', 'AB', 'QC', 'MB', 'SK', 'NS', 'NB', 'NL', 'PE', 'YT', 'NT', 'NU',
] as const;
export type ProvinceCode = (typeof PROVINCE_CODES)[number];

export const provinceSchema = z.enum(PROVINCE_CODES);

export interface ProvincialFormularyEntry {
  /** Jurisdiction name used in the machine-readable note, not a UI label. */
  name: string;
  /** The real public drug plan name, shown as a proper noun. */
  formularyName: string;
  /** The province's own public formulary page, or null until human-verified. */
  publicLookupUrl: string | null;
  /** The official monograph source, or null until human-verified. */
  monographUrl: string | null;
  /** True only after a human has opened and confirmed the entry's links. */
  verified: boolean;
}

/** Ontario's live formulary is already shipped by the Ontario consultation tools. */
const ONTARIO_FORMULARY = 'https://www.formulary.health.gov.on.ca/formulary/';

export const PROVINCIAL_FORMULARIES: Record<ProvinceCode, ProvincialFormularyEntry> = {
  ON: {
    name: 'Ontario',
    formularyName: 'Ontario Drug Benefit (ODB)',
    publicLookupUrl: ONTARIO_FORMULARY,
    monographUrl: null,
    verified: true,
  },
  BC: {
    name: 'British Columbia',
    formularyName: 'BC PharmaCare',
    publicLookupUrl: null,
    monographUrl: null,
    verified: false,
  },
  AB: {
    name: 'Alberta',
    formularyName: 'Alberta Drug Benefit List',
    publicLookupUrl: null,
    monographUrl: null,
    verified: false,
  },
  QC: {
    name: 'Quebec',
    formularyName: 'RAMQ Liste des médicaments',
    publicLookupUrl: null,
    monographUrl: null,
    verified: false,
  },
  MB: {
    name: 'Manitoba',
    formularyName: 'Manitoba Pharmacare',
    publicLookupUrl: null,
    monographUrl: null,
    verified: false,
  },
  SK: {
    name: 'Saskatchewan',
    formularyName: 'Saskatchewan Drug Plan',
    publicLookupUrl: null,
    monographUrl: null,
    verified: false,
  },
  NS: {
    name: 'Nova Scotia',
    formularyName: 'Nova Scotia Pharmacare',
    publicLookupUrl: null,
    monographUrl: null,
    verified: false,
  },
  NB: {
    name: 'New Brunswick',
    formularyName: 'New Brunswick Drug Plans',
    publicLookupUrl: null,
    monographUrl: null,
    verified: false,
  },
  NL: {
    name: 'Newfoundland and Labrador',
    formularyName: 'Newfoundland and Labrador Prescription Drug Program',
    publicLookupUrl: null,
    monographUrl: null,
    verified: false,
  },
  PE: {
    name: 'Prince Edward Island',
    formularyName: 'PEI Pharmacare',
    publicLookupUrl: null,
    monographUrl: null,
    verified: false,
  },
  YT: {
    name: 'Yukon',
    formularyName: 'Yukon Health Care Insurance Plan drug benefits',
    publicLookupUrl: null,
    monographUrl: null,
    verified: false,
  },
  NT: {
    name: 'Northwest Territories',
    formularyName: 'NWT Health and Social Services drug benefits',
    publicLookupUrl: null,
    monographUrl: null,
    verified: false,
  },
  NU: {
    name: 'Nunavut',
    formularyName: 'Nunavut Health Insurance Plan',
    publicLookupUrl: null,
    monographUrl: null,
    verified: false,
  },
};

export interface ProvincialFormularyBadge {
  term: string;
  status: 'not-available-in-province';
  province: ProvinceCode;
  formularyName: string;
  publicLookupUrl: string | null;
  monographUrl: string | null;
  note: string;
}

/** Only a human-confirmed entry may expose a URL; everything else is null. */
function exposedUrl(entry: ProvincialFormularyEntry, url: string | null) {
  return entry.verified ? url : null;
}

/**
 * An explicit non-answer for a clinician outside Ontario: the province's plan
 * name and (only when human-verified) its own lookup links, with no Ontario
 * status, colour or DIN. An absent link is honest; an invented one is not.
 */
export function provincialFormularyBadges(
  terms: readonly string[],
  province: Exclude<ProvinceCode, 'ON'>,
): ProvincialFormularyBadge[] {
  const cleanTerms = [...new Set(terms.map((t) => t.trim()).filter((t) => t.length >= 3 && t.length <= 60))].slice(0, 15);
  const entry = PROVINCIAL_FORMULARIES[province];
  const publicLookupUrl = exposedUrl(entry, entry.publicLookupUrl);
  const monographUrl = exposedUrl(entry, entry.monographUrl);
  const note = `Only an Ontario ODB snapshot is bundled in GPTDoc. This is not a ${entry.name} coverage status: check ${entry.formularyName} in the province's own source.`;
  return cleanTerms.map((term) => ({
    term,
    status: 'not-available-in-province',
    province,
    formularyName: entry.formularyName,
    publicLookupUrl,
    monographUrl,
    note,
  }));
}
