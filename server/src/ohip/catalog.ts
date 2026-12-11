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

export const FEE_REVIEW = 'The physician must confirm each suggestion. Fee eligibility depends on specialty, setting and time rules.';
