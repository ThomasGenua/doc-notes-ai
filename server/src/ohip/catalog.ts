import type { CareSetting } from './settings.js';
import { diagnosticRows, feeRows, type CodeRow } from './data.js';

export type OhipKind = 'diagnostic' | 'fee';
export interface OhipEntry { code: string; description: string; page: number; context: string }

function entries(rows: readonly CodeRow[]): OhipEntry[] {
  return rows.map(([code, description, page, context]) => ({ code, description, page, context }));
}

const catalog = { diagnostic: entries(diagnosticRows), fee: entries(feeRows) };
// Two physician identifiers have multiple descriptions in the diagnostic publication.
const diagnoses = new Map<string, OhipEntry>();
for (const row of catalog.diagnostic.filter(entry => !entry.context)) {
  const previous = diagnoses.get(row.code);
  diagnoses.set(row.code, previous ? { ...previous, description: previous.description + ' / ' + row.description } : row);
}
const physicianCodes = {
  diagnostic: diagnoses,
  fee: new Map(catalog.fee.map(row => [row.code, row])),
};

export function physicianCode(kind: OhipKind, value: unknown): OhipEntry | undefined {
  if (typeof value !== 'string') return undefined;
  return physicianCodes[kind].get(value.trim().toUpperCase());
}

export function searchOhip(kind: OhipKind, query: string): OhipEntry[] {
  const terms = query.toLowerCase().trim().split(/\s+/);
  return catalog[kind].filter(row => {
    const text = `${row.code} ${row.description} ${row.context}`.toLowerCase();
    return terms.every(term => text.includes(term));
  });
}

/**
 * Only use settings supported by the imported listing. Many rows identify a
 * specialty, procedure or time band alone. Those stay available in code lookup.
 */
export function feeMatchesSetting(row: Pick<OhipEntry, 'code' | 'description' | 'context'>, setting: CareSetting): boolean {
  const { code, description, context } = row;
  if (/long-term care|nursing home/i.test(context + ' ' + description)) return false;
  if (/virtual care services|telephone management|telephone advice/i.test(context)) return setting === 'virtual';
  if (/non-emergency hospital in-patient services/i.test(context)) return setting === 'inpatient';
  if (/emergency department/i.test(context) || /^emergency department\b/i.test(description)) return setting === 'emergency';
  if (/home and self care services/i.test(context)) return false; // Includes self-administered services.
  if (/\b(?:house call|home visit)\b/i.test(description)) return setting === 'home';
  if (/physician[’']s office/i.test(context)) return setting === 'office';
  // General office assessments are listed under the specialty; hospital,
  // emergency and institutional assessments have separate listings.
  return setting === 'office' && code.startsWith('A')
    && /^FAMILY PRACTICE & PRACTICE IN GENERAL \(00\)(?: \/ GENERAL LISTINGS)?$/i.test(context)
    && /^(?:(?:minor|mini|general|intermediate) (?:re-)?assessment\b|(?:repeat )?consultation$|enhanced 18 month well baby visit\b)/i.test(description);
}

export const FEE_REVIEW = 'The physician must confirm each suggestion. Fee eligibility depends on specialty, setting and time rules.';
