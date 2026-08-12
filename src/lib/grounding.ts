/**
 * Normalises the output of the note-grounding check.
 *
 * The check asks a model whether each assertion in a generated SOAP note is
 * actually supported by the transcript it came from. The model returns JSON,
 * and this module is what stands between that JSON and a panel a clinician
 * reads before signing the note — so it assumes nothing about the shape and
 * discards anything it cannot make sense of.
 *
 * The bias throughout is that a claim which cannot be parsed is dropped rather
 * than shown as `supported`. Silently downgrading a flag to "fine" is the one
 * failure mode that makes this feature worse than not having it: it would put
 * a reassuring green panel in front of a note nobody checked.
 */

export type ClaimStatus = 'supported' | 'chart' | 'unsupported' | 'contradicted';
export type ClaimSection = 'subjective' | 'objective' | 'assessment' | 'plan' | 'other';

export interface GroundedClaim {
  text: string;
  section: ClaimSection;
  status: ClaimStatus;
  /** Verbatim quote from the transcript or chart. Empty when unsupported. */
  evidence: string;
}

const STATUSES: ClaimStatus[] = ['contradicted', 'unsupported', 'chart', 'supported'];
const SECTIONS: ClaimSection[] = ['subjective', 'objective', 'assessment', 'plan', 'other'];

/** Worst first — the order the panel lists them in, and how it is summarised. */
const SEVERITY: Record<ClaimStatus, number> = {
  contradicted: 0,
  unsupported: 1,
  chart: 2,
  supported: 3,
};

/** A model that returns hundreds of claims has misread the task. */
const MAX_CLAIMS = 200;

export function normalizeClaims(raw: unknown): GroundedClaim[] {
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { claims?: unknown })?.claims)
      ? (raw as { claims: unknown[] }).claims
      : [];

  const claims: GroundedClaim[] = [];

  for (const entry of list.slice(0, MAX_CLAIMS)) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;

    const text = typeof row.text === 'string' ? row.text.trim() : '';
    if (!text) continue;

    const status = STATUSES.find((s) => s === row.status);
    // An unrecognised status is dropped, not defaulted. Defaulting to
    // 'supported' would hide a real finding behind a parse bug; defaulting to
    // 'unsupported' would invent one.
    if (!status) continue;

    const section = SECTIONS.find((s) => s === row.section) ?? 'other';
    const evidence = typeof row.evidence === 'string' ? row.evidence.trim() : '';

    claims.push({ text, section, status, evidence });
  }

  return claims.sort((a, b) => SEVERITY[a.status] - SEVERITY[b.status]);
}

/**
 * Drops claims whose quoted evidence does not appear in the sources.
 *
 * The prompt requires `evidence` to be verbatim, which makes it checkable
 * without a model: if the quote is not in the transcript or the chart, the
 * grounding check has itself produced something ungrounded, and a claim marked
 * `supported` on the strength of an invented quote is the worst output this
 * feature can produce — it is a fabrication wearing a verification badge.
 *
 * Such a claim is re-marked `unsupported` rather than dropped. The assertion is
 * still in the note and still unverified; losing the row would hide it.
 *
 * `contradicted` is left alone even when its quote does not match. It is
 * already a "look at this" flag, and demoting it on a quoting technicality
 * would weaken the most serious finding the check produces.
 */
export function checkEvidence(claims: GroundedClaim[], sources: string): GroundedClaim[] {
  const haystack = normalizeForMatch(sources);

  return claims.map((claim) => {
    if (claim.status !== 'supported' && claim.status !== 'chart') return claim;
    if (!claim.evidence) return { ...claim, status: 'unsupported' as const, evidence: '' };

    const needle = normalizeForMatch(claim.evidence);
    if (needle && haystack.includes(needle)) return claim;

    return { ...claim, status: 'unsupported' as const, evidence: '' };
  });
}

/**
 * Whitespace, case and quote marks are collapsed before matching.
 *
 * A model quoting accurately still reflows line breaks, and transcripts arrive
 * with the speech engine's own punctuation. Matching literally would reject
 * correct quotes for cosmetic reasons and turn every supported claim into a
 * false flag — which trains the clinician to ignore the panel, the one outcome
 * that makes this feature actively harmful.
 */
function normalizeForMatch(value: string): string {
  return value
    .toLowerCase()
    .replace(/[‘’“”]/g, "'")
    .replace(/[^a-z0-9'\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface GroundingSummary {
  total: number;
  contradicted: number;
  unsupported: number;
  chart: number;
  supported: number;
  /** True when nothing needs the clinician's attention. */
  clean: boolean;
}

export function summarize(claims: GroundedClaim[]): GroundingSummary {
  const count = (status: ClaimStatus) => claims.filter((c) => c.status === status).length;

  const contradicted = count('contradicted');
  const unsupported = count('unsupported');

  return {
    total: claims.length,
    contradicted,
    unsupported,
    chart: count('chart'),
    supported: count('supported'),
    // Deliberately not "no contradictions": an unsupported assertion in a
    // signed clinical note is the finding this exists for.
    clean: contradicted === 0 && unsupported === 0,
  };
}
