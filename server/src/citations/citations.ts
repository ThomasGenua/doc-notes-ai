/**
 * Deciding whether a citation an AI produced refers to a real paper.
 *
 * Every citation this system shows a clinician is currently the model's
 * recollection. The prompts say "do not fabricate PMIDs, DOIs, or URLs", which
 * is an instruction, not a mechanism — nothing downstream ever checked. A
 * plausible-looking reference to a trial that does not exist is the worst
 * failure mode a clinical evidence tool has, because it is indistinguishable
 * from a real one at a glance.
 *
 * This module is the pure half of the check: extracting identifiers, and
 * deciding whether a title returned by PubMed or Crossref is the same paper as
 * the one the model claimed. The network half lives in verify-citations.
 */

export type VerificationStatus =
  /** Resolved to a real record whose title matches. */
  | 'verified'
  /** The identifier resolves, but to a different paper than the model named. */
  | 'mismatch'
  /** Nothing was found for the identifier or the title. */
  | 'not_found'
  /** The lookup itself failed — network, rate limit. Says nothing either way. */
  | 'unchecked';

export interface CitationVerification {
  status: VerificationStatus;
  /** Where the answer came from, for display. */
  source?: 'pubmed' | 'crossref';
  /** Confirmed identifiers, so the UI can link to the record rather than the model's URL. */
  pmid?: string;
  doi?: string;
  /** The title as the registry has it — shown when it disagrees with the claim. */
  resolvedTitle?: string;
  /** 0–1 title agreement, for triage of near-misses. */
  similarity?: number;
}

export interface Citation {
  n?: number;
  title: string;
  source?: string;
  url?: string;
  verification?: CitationVerification;
}

/**
 * Above this, two titles are the same paper. Chosen to tolerate the ways a
 * model rewrites a title — dropped subtitles, expanded acronyms, "et al"
 * noise, British/American spelling — while still separating distinct papers on
 * the same topic, which in this domain often share most of their vocabulary.
 */
export const TITLE_MATCH_THRESHOLD = 0.62;

/** Words too common in paper titles to carry any signal about identity. */
const STOPWORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or',
  'the', 'to', 'with', 'versus', 'vs', 'study', 'trial', 'randomized',
  'randomised', 'controlled', 'clinical', 'patients', 'patient', 'effect',
  'effects', 'analysis',
]);

/**
 * A token long enough that its presence in one title and absence from the
 * other means the titles are about different things. Drug names and the
 * technical nouns that distinguish one paper from another are long; short
 * words that differ are usually grammatical noise.
 */
const DISTINCTIVE_LENGTH = 7;

/**
 * Folds the spelling variation that would otherwise make two renderings of the
 * same title look like different papers: accents, British/American medical
 * spellings (paediatric/pediatric, anaemia/anemia, -isation/-ization), and
 * plurals.
 */
function foldWord(word: string): string {
  let w = word
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/ae|oe/g, 'e')
    .replace(/isation$/, 'ization')
    .replace(/ise$/, 'ize');
  // Singularise, but not so eagerly that short words lose their identity.
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  return w;
}

export function normalizeTitle(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .map(foldWord)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

/**
 * True when each title carries a distinctive word the other lacks.
 *
 * This is the check that stops a fabricated citation from verifying against a
 * real paper. "Dapagliflozin in Patients with Chronic Kidney Disease" and
 * "Empagliflozin in Patients with Chronic Kidney Disease" share three of four
 * content words and score 0.75 by Dice — comfortably above any threshold loose
 * enough to still accept a legitimate subtitle. What separates them is not how
 * much they share but that each names a drug the other does not.
 *
 * Deliberately bidirectional. A registry title that merely adds a trial
 * acronym is a superset, contributing unique words in one direction only, and
 * must still verify.
 */
export function hasDistinctiveConflict(a: string, b: string): boolean {
  const left = new Set(normalizeTitle(a));
  const right = new Set(normalizeTitle(b));

  const uniqueTo = (from: Set<string>, other: Set<string>) =>
    [...from].some((w) => w.length >= DISTINCTIVE_LENGTH && !other.has(w));

  return uniqueTo(left, right) && uniqueTo(right, left);
}

/**
 * Title agreement as a Dice coefficient over content words.
 *
 * Dice rather than Jaccard because a registry title is often a superset of the
 * model's (subtitles, trial acronyms in parentheses), and Jaccard punishes that
 * asymmetry hard enough to reject correct matches.
 */
export function titleSimilarity(a: string, b: string): number {
  const left = new Set(normalizeTitle(a));
  const right = new Set(normalizeTitle(b));
  if (left.size === 0 || right.size === 0) return 0;

  let shared = 0;
  for (const word of left) if (right.has(word)) shared++;
  return (2 * shared) / (left.size + right.size);
}

/**
 * Pulls a PubMed id out of a citation URL.
 *
 * Only accepts a pubmed.ncbi.nlm.nih.gov host — a bare run of digits anywhere
 * in a URL is far more likely to be a year or a volume than a PMID, and a
 * wrong PMID would resolve to a real but unrelated paper, which reads as
 * "verified" to a clinician.
 */
export function extractPmid(url?: string): string | undefined {
  if (!url) return undefined;
  const match = /pubmed\.ncbi\.nlm\.nih\.gov\/(\d{1,8})/i.exec(url);
  return match ? match[1] : undefined;
}

/**
 * Pulls a DOI out of a citation URL or a free-text source string.
 *
 * DOIs are `10.<registrant>/<suffix>` where the suffix may contain almost
 * anything; trailing punctuation from prose is stripped rather than treated as
 * part of the identifier.
 */
export function extractDoi(value?: string): string | undefined {
  if (!value) return undefined;
  const match = /\b(10\.\d{4,9}\/[^\s"'<>]+)/i.exec(value);
  // The capture group is guaranteed by the pattern, but the server's tsconfig
  // enables noUncheckedIndexedAccess where the edge-function build did not, so
  // it has to be narrowed rather than asserted.
  if (!match?.[1]) return undefined;
  return match[1].replace(/[.,;:)\]}>]+$/, '');
}

/**
 * Grades a registry result against what the model claimed.
 *
 * A resolved identifier whose title disagrees is 'mismatch', not 'not_found':
 * the distinction matters because it usually means the model attached a real
 * identifier to an invented paper, which is more misleading than a citation
 * that simply cannot be found.
 */
export function gradeMatch(
  claimedTitle: string,
  resolvedTitle: string | undefined,
  source: 'pubmed' | 'crossref',
  ids: { pmid?: string; doi?: string },
): CitationVerification {
  if (!resolvedTitle) {
    return { status: 'not_found', source, ...ids };
  }
  const similarity = titleSimilarity(claimedTitle, resolvedTitle);

  // Both tests must pass. Overlap alone accepts a swapped drug name; the
  // conflict check alone accepts two unrelated titles that happen to share no
  // long words.
  const matches =
    similarity >= TITLE_MATCH_THRESHOLD &&
    !hasDistinctiveConflict(claimedTitle, resolvedTitle);

  return {
    status: matches ? 'verified' : 'mismatch',
    source,
    resolvedTitle,
    similarity: Math.round(similarity * 100) / 100,
    ...ids,
  };
}

/**
 * Builds the PubMed term for a title search.
 *
 * Quoted and scoped to the title field: an unquoted title search returns
 * whatever shares its vocabulary, and a topically similar paper scoring above
 * threshold would be verified as the wrong article.
 */
export function pubmedTitleQuery(title: string): string {
  const cleaned = title.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
  return `"${cleaned}"[Title]`;
}
