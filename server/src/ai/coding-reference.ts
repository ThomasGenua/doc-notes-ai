import { feeMatchesSetting } from '../ohip/catalog.js';
import type { CareSetting } from '../ohip/settings.js';
import { diagnosticRows, feeRows, type CodeRow } from '../ohip/data.js';
import type { AiFunctionSpec, MessageContent } from './registry.js';

/** Lexical retrieval keeps the Ministry excerpts small enough for each model tier. */
function index(rows: readonly CodeRow[]) {
  const frequency = new Map<string, number>();
  const documents = rows.map(([code, description, , context]) => {
    const tokens = new Set((code + ' ' + description + ' ' + context).toLowerCase().match(/[a-z0-9]{3,}/g));
    for (const token of tokens) frequency.set(token, (frequency.get(token) ?? 0) + 1);
    return { code, description, context, tokens };
  });
  return { documents, frequency };
}
const diagnostic = index(diagnosticRows.filter(row => !row[3]));
const fee = index(feeRows);

function candidates(catalog: typeof diagnostic, terms: Set<string>, setting?: CareSetting) {
  const rows = setting ? catalog.documents.filter(row => feeMatchesSetting(row, setting)) : catalog.documents;
  return rows.map(row => {
    let score = 0;
    for (const term of row.tokens) {
      if (terms.has(term)) score += Math.log(catalog.documents.length / catalog.frequency.get(term)!);
    }
    return { row, score };
  }).filter(hit => hit.score > 0).sort((a, b) => b.score - a.score).slice(0, 24)
    .map(({ row }) => `${row.code} ${row.description} ${row.context}`.trim()).join('\n');
}

export function withCodingReference(spec: AiFunctionSpec, content: MessageContent, setting: CareSetting = 'office'): string {
  if (!spec.coding || spec.coding === 'ocr' || typeof content !== 'string') return spec.systemPrompt;
  const terms = new Set(content.toLowerCase().match(/[a-z0-9]{3,}/g));
  const excerpts = ['OHIP diagnostic reference', candidates(diagnostic, terms)];
  if (spec.coding === 'suggestions') excerpts.push('OHIP physician fee reference', candidates(fee, terms, setting));
  return [spec.systemPrompt, 'Use only supported suggestions. These official excerpts are available for reference.', ...excerpts].join('\n');
}
