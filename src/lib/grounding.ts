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

/**
 * Something the transcript establishes that the note does not reflect.
 *
 * The claims above run one direction only — note to sources — which catches an
 * invented finding and cannot, even in principle, catch a missing one. Those
 * are not symmetrical risks: an unsupported line is visible to anyone reading
 * the note, while an allergy that was discussed and never written down is
 * invisible precisely because it is absent, and is the more dangerous of the
 * two downstream.
 *
 * `quote` is verbatim from the transcript and verified against it, for the
 * same reason claim evidence is: a fabricated omission would send a clinician
 * looking for something nobody said.
 */
export interface NoteOmission {
  /** What the transcript establishes, in the auditor's words. */
  summary: string;
  /** Verbatim transcript quote establishing it. */
  quote: string;
  category: OmissionCategory;
}

/**
 * Deliberately narrow. The value here is a short list a clinician will read,
 * not an exhaustive diff of transcript against note — a consultation contains
 * a great deal that correctly never reaches the record, and reporting all of
 * it would train them to close the panel.
 */
export type OmissionCategory =
  | 'allergy'
  | 'medication'
  | 'symptom'
  | 'measurement'
  | 'follow-up'
  | 'other';

const OMISSION_CATEGORIES: OmissionCategory[] = [
  'allergy',
  'medication',
  'symptom',
  'measurement',
  'follow-up',
  'other',
];

/** A list longer than this is a model malfunction, not a careful note review. */
const MAX_OMISSIONS = 12;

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

/**
 * Reads the omissions out of a model response, defensively.
 *
 * Mirrors normalizeClaims: an unrecognised shape is dropped rather than
 * coerced, because a malformed omission rendered as a real one sends a
 * clinician hunting through a transcript for something that was never there.
 */
export function normalizeOmissions(raw: unknown): NoteOmission[] {
  const source = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { omissions?: unknown })?.omissions)
      ? (raw as { omissions: unknown[] }).omissions
      : [];

  const out: NoteOmission[] = [];
  for (const entry of source) {
    if (!entry || typeof entry !== 'object') continue;
    const o = entry as Record<string, unknown>;
    const summary = typeof o.summary === 'string' ? o.summary.trim() : '';
    const quote = typeof o.quote === 'string' ? o.quote.trim() : '';
    // Both are required. A summary with no quote cannot be checked against the
    // transcript, and an unverifiable claim about a missing allergy is exactly
    // the kind of thing this must not assert.
    if (!summary || !quote) continue;

    const category = OMISSION_CATEGORIES.includes(o.category as OmissionCategory)
      ? (o.category as OmissionCategory)
      : 'other';

    out.push({ summary, quote, category });
    if (out.length >= MAX_OMISSIONS) break;
  }
  return out;
}

/**
 * Drops any omission whose quote is not actually in the transcript.
 *
 * The same guard checkEvidence applies to claims, for the same reason and with
 * the same matcher. A model that invents the quote has invented the omission.
 */
export function checkOmissions(omissions: NoteOmission[], transcript: string): NoteOmission[] {
  const haystack = normalizeForMatch(transcript);
  return omissions.filter((o) => {
    const needle = normalizeForMatch(o.quote);
    return needle.length > 0 && haystack.includes(needle);
  });
}

export interface GroundingSummary {
  total: number;
  contradicted: number;
  unsupported: number;
  chart: number;
  supported: number;
  /** Transcript content of clinical significance the note does not reflect. */
  omissions: number;
  /** True when nothing needs the clinician's attention. */
  clean: boolean;
}

export function summarize(claims: GroundedClaim[], omissions: NoteOmission[] = []): GroundingSummary {
  const count = (status: ClaimStatus) => claims.filter((c) => c.status === status).length;

  const contradicted = count('contradicted');
  const unsupported = count('unsupported');

  return {
    total: claims.length,
    contradicted,
    unsupported,
    chart: count('chart'),
    supported: count('supported'),
    omissions: omissions.length,
    // Deliberately not "no contradictions": an unsupported assertion in a
    // signed clinical note is the finding this exists for. Possible omissions
    // count too — a note missing a discussed allergy is not a clean note, and
    // saying otherwise would be the panel's most damaging possible claim.
    clean: contradicted === 0 && unsupported === 0 && omissions.length === 0,
  };
}
