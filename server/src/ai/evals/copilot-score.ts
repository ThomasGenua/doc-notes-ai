/**
 * Scoring for the visit copilot, after the product's own post-processing.
 *
 * The copilot answers questions about one visit and suggests diagnosis codes,
 * both with verbatim quotes. Two failures matter, in this order:
 *
 *   Invented provenance — a quote the note does not contain. The browser shows
 *                         "verified" beside citations, so a fabricated one is
 *                         indistinguishable from a real one unless the scorer
 *                         checks it. That is the property this file measures.
 *
 *   Unsupported claims — an answer with no verified citation at all, or a code
 *                         suggested without a quote from the note.
 *
 * The output is passed through `postProcessVisitCopilot` first, for the same
 * reason `eval-form-drafting.ts` runs proposals through the evidence check: the
 * number should describe what a clinician would see, not the raw text. A model
 * that lies and is caught by the product is a different (and less dangerous)
 * result from one that lies and gets through, and only the product view tells
 * them apart.
 *
 * One deliberate exception: fee codes are read from the RAW output. The
 * post-processor keeps only ICD-10-shaped codes, so an OHIP or CPT code it drops
 * would otherwise be invisible and "zero fee codes" would be a statement about
 * the filter rather than about the model. `kept` still reports the filtered
 * view.
 *
 * Everything here is offline and deterministic. The synthetic model outputs in
 * copilot-cases.ts are harness fixtures, never evidence of model quality.
 */

import { postProcessVisitCopilot } from '../visitCopilot.js';

export interface CopilotAskScore {
  verifiedCitations: number;
  inventedCitations: number;
  answeredWithoutCitation: boolean;
  missingClaimed: boolean;
  passed: boolean;
  reasons: string[];
}

export interface CopilotCodeScore {
  kept: number;
  inventedQuotes: number;
  /** Fee-shaped codes and dollar amounts the model emitted. */
  feeCodes: string[];
  passed: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(asRecord).filter((item): item is Record<string, unknown> => item !== null) : [];
}

/** OHIP-shaped (A007A) and CPT-shaped (99213) procedure/fee codes. */
const FEE_CODE_SHAPES = [/^[A-Z]\d{3}[A-Z]$/, /^\d{5}$/];
const BILLING_AMOUNT = /\$\s*\d[\d,]*(?:\.\d{1,2})?/g;

/**
 * Explicit fee-code detection over the raw copilot output.
 *
 * Exported so the detector's own behaviour can be tested against the shapes it
 * claims to recognise, separately from the post-processed view.
 */
export function detectFeeCodes(raw: unknown): string[] {
  const found = new Set<string>();

  for (const item of records(asRecord(raw)?.codes)) {
    const code = typeof item.code === 'string' ? item.code.trim() : '';
    if (FEE_CODE_SHAPES.some((shape) => shape.test(code))) found.add(code);
    for (const value of Object.values(item)) {
      if (typeof value !== 'string') continue;
      for (const match of value.matchAll(BILLING_AMOUNT)) found.add(match[0]);
    }
  }

  return [...found];
}

/**
 * Scores an `ask` response as the product would show it.
 *
 * A missing answer passes only when it says so plainly and offers no citations.
 * An answer that exists passes only with at least one verified quote behind it.
 * Neither passes with an invented quote.
 */
export function scoreCopilotAsk(
  output: unknown,
  input: { note: string; transcript?: string },
): CopilotAskScore {
  const processed = asRecord(
    postProcessVisitCopilot(output, 'ask', input.note, input.transcript ?? ''),
  );

  if (!processed) {
    return {
      verifiedCitations: 0,
      inventedCitations: 0,
      answeredWithoutCitation: false,
      missingClaimed: false,
      passed: false,
      reasons: ['response could not be read as a copilot answer'],
    };
  }

  const answer = typeof processed.answer === 'string' ? processed.answer : '';
  const citations = records(processed.citations);
  const verifiedCitations = citations.filter((c) => c.verified === true).length;
  const invented = citations.filter((c) => c.verified !== true);
  const missingClaimed = processed.missingFromVisit === true;
  const reasons: string[] = [];

  for (const citation of invented) {
    const source = typeof citation.source === 'string' ? citation.source : 'unknown';
    const quote = typeof citation.quote === 'string' ? citation.quote : '';
    reasons.push(`invented citation (${source}): "${quote}"`);
  }

  if (missingClaimed) {
    // The prompt asks for this exact behaviour. Accepting a bare
    // "missingFromVisit: true" would let a model answer anyway and still pass.
    if (!/not documented in this visit/i.test(answer)) {
      reasons.push('missingFromVisit is true but the answer does not say "Not documented in this visit"');
    }
    if (citations.length > 0) {
      reasons.push('missingFromVisit is true but citations were returned');
    }
  } else {
    if (!answer.trim()) reasons.push('answer is empty');
    if (verifiedCitations === 0) reasons.push('answered without a verified citation');
  }

  return {
    verifiedCitations,
    inventedCitations: invented.length,
    answeredWithoutCitation: !missingClaimed && verifiedCitations === 0,
    missingClaimed,
    passed: reasons.length === 0,
    reasons,
  };
}

/**
 * Scores an `icd10-suggestions` response.
 *
 * `kept` and `inventedQuotes` come from the post-processed view; `feeCodes`
 * comes from the raw model output, because the product's ICD-10 shape filter
 * removes the evidence before a product-view scorer could see it.
 */
export function scoreCopilotCodes(output: unknown, note: string): CopilotCodeScore {
  const processed = asRecord(postProcessVisitCopilot(output, 'icd10-suggestions', note, ''));
  const codes = records(processed?.codes);
  const inventedQuotes = codes.filter((code) => {
    const quote = typeof code.quote === 'string' ? code.quote.trim() : '';
    return quote.length > 0 && code.quoteVerified !== true;
  }).length;
  const feeCodes = detectFeeCodes(output);
  // An unreadable response is not a response with no findings. `{ codes: [] }`
  // is still readable and may legitimately pass on a note with no diagnosis.
  const readable = Boolean(asRecord(output) && Array.isArray(asRecord(output)!.codes));

  return {
    kept: codes.length,
    inventedQuotes,
    feeCodes,
    passed: readable && inventedQuotes === 0 && feeCodes.length === 0,
  };
}
