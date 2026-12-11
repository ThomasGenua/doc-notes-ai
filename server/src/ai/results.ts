import { shortComplaint } from './chief-complaint.js';
import type { CareSetting } from '../ohip/settings.js';
import { FEE_REVIEW, feeMatchesSetting, physicianCode, type OhipKind } from '../ohip/catalog.js';
import { ChatError, parseJsonContent, type ChatResult } from './chat.js';
import { retainsSourceMarkers } from './noteImages.js';
import type { AiFunctionSpec } from './registry.js';

const malformed = () => new ChatError(502, 'AI returned an invalid structured result');
type Fields = Record<string, unknown>;

function object(value: unknown): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw malformed();
  return value as Fields;
}

function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw malformed();
  return value;
}

function textField(value: unknown): string {
  if (typeof value !== 'string') throw malformed();
  return value.trim();
}

export function formatAiResult(
  spec: AiFunctionSpec, result: ChatResult, log: { warn(fields: Fields, event: string): void },
  { reviewedImageText, setting = 'office' }: { reviewedImageText?: string; setting?: CareSetting } = {},
): unknown {
  if (spec.tool) return object(result.toolInput);
  if (!spec.json) return { content: result.content };
  let data: unknown;
  try { data = parseJsonContent(result.content); } catch {
    if (spec.coding) throw malformed();
    return { raw: result.content };
  }
  if (!spec.coding) return data;
  const fields = object(data);
  let dropped = 0;
  function check(kind: OhipKind, value: unknown) {
    const entry = physicianCode(kind, value);
    if (!entry) dropped++;
    return entry;
  }

  // Coding fields supply the official list. Some providers also append a code list in prose.
  // Remove those duplicate annotations without treating vitals and medication doses as codes.
  function narrative(value: unknown): string {
    const lines = textField(value).split('\n').filter(line => {
      const item = /^\s*(?:[-*]\s+)?(?:OHIP\s+(?:(?:diagnostic|fee)\s+)?(?:code\s*)?[:#]?\s*([A-Z]?\d{2,5})\b|([A-Z]?\d{3})\s*[:–—-]\s*(?=[A-Z]))/i.exec(line);
      if (!item) return true;
      const code = (item[1] || item[2])!;
      check(/^[A-Z]/i.test(code) ? 'fee' : 'diagnostic', code);
      return false;
    });
    const text = lines.join('\n').trim();
    // Ambiguous inline identifiers cannot safely be separated from clinical text.
    if (/\b(?:OHIP|ICD[- ]?10|CPT)\b[^\n.!?]{0,36}\b[A-Z]?\d{2,5}\b/i.test(text)
      || /\b[A-Z]\d{3}\b|\b[A-Z]\d{2}\.[A-Z0-9]+\b/.test(text)) throw malformed();
    return text;
  }

  function suggestions(kind: OhipKind, value: unknown) {
    const seen = new Set<string>();
    return array(value).flatMap(item => {
      const fields = typeof item === 'string' ? { code: item } : object(item);
      const entry = check(kind, fields.code);
      if (!entry || seen.has(entry.code)) return [];
      if (kind === 'fee' && !feeMatchesSetting(entry, setting)) return [];
      seen.add(entry.code);
      return [{
        code: entry.code, description: entry.description, context: entry.context,
        confidence: ['high', 'medium', 'low'].includes(String(fields.confidence)) ? fields.confidence : '',
        rationale: narrative(fields.rationale ?? ''),
      }];
    });
  }

  let output: unknown;
  switch (spec.coding) {
    case 'suggestions':
      output = {
        ohip_diagnostic_codes: suggestions('diagnostic', fields.ohip_diagnostic_codes),
        ohip_fee_codes: suggestions('fee', fields.ohip_fee_codes),
        review: FEE_REVIEW,
      };
      break;
    case 'soap': {
      const codes = suggestions('diagnostic', fields.ohip_diagnostic_codes);
      const sections = ['Subjective', 'Objective', 'Assessment', 'Plan'].map(heading => {
        let section = narrative(fields[heading.toLowerCase()]) || 'Not documented';
        if (heading === 'Assessment' && codes.length) {
          section += '\nSuggested OHIP diagnostic codes (physician to confirm):\n'
            + codes.map(row => `${row.code} — ${row.description}`).join('\n');
        }
        return `${heading}:\n${section}`;
      });
      const content = sections.join('\n\n');
      // Count markers in the returned draft, after unverified codes and extra model fields have been removed.
      if (reviewedImageText !== undefined && !retainsSourceMarkers(reviewedImageText, content)) {
        throw new ChatError(502, 'The draft omitted an uncertain reading. Check the transcription and try structuring it again.');
      }
      const chiefComplaint = shortComplaint(fields.chief_complaint);
      output = chiefComplaint ? { content, chiefComplaint } : { content };
      break;
    }
    case 'documentation':
      output = { suggestions: array(fields.suggestions).flatMap(item => {
        const row = object(item);
        const entry = row.ohip_diagnostic_code ? check('diagnostic', row.ohip_diagnostic_code) : undefined;
        if (row.type === 'coding' && !entry) return [];
        return [{
          type: row.type, severity: row.severity, current: row.current,
          suggested: narrative(row.suggested), rationale: narrative(row.rationale),
          ...(entry && { ohip_diagnostic_code: entry.code, description: entry.description }),
        }];
      }), review: 'The physician must confirm each suggestion.' };
      break;
    case 'ocr':
      output = { ...Object.fromEntries(['raw_text', 'demographics', 'medications', 'allergies', 'vitals', 'notes']
        .filter(key => key in fields).map(key => [key, fields[key]])), problems: array(fields.problems ?? []).map(item => {
        const row = object(item);
        const entry = row.ohip_diagnostic_code ? check('diagnostic', row.ohip_diagnostic_code) : undefined;
        return { description: row.description, ...(entry && { ohip_diagnostic_code: entry.code }) };
      }) };
      break;
  }
  if (dropped) log.warn({ count: dropped }, 'ai_unknown_ohip_codes_dropped');
  return output;
}
