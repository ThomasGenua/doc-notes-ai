/**
 * Resolving a citation against PubMed and Crossref.
 *
 * Split out of the verify-citations handler so the response parsing can be
 * exercised without a network. That matters more here than usual: the shapes
 * below are the parts most likely to be wrong, and a parser that quietly reads
 * `undefined` out of an unexpected shape would report every citation as
 * 'not_found' — which reads as "the AI fabricated this" rather than "our
 * parser broke".
 *
 * Everything is defensive for the same reason. No path throws on a surprising
 * payload; unrecognised shapes become 'unchecked', which the UI presents as
 * "could not check" rather than as a verdict.
 */
import {
  type Citation,
  type CitationVerification,
  extractDoi,
  extractPmid,
  gradeMatch,
  pubmedTitleQuery,
} from './citations.js';

const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const CROSSREF = 'https://api.crossref.org/works';

/** Crossref asks identifying callers to say who they are, and serves them better. */
export const USER_AGENT =
  'doc-notes-ai/1.0 (clinical citation verification; mailto:support@example.com)';

/**
 * NCBI allows 3 requests/second without an API key. Requests go one at a time
 * with this gap rather than in parallel — being rate-limited would turn
 * verifiable citations into 'unchecked', the least useful outcome.
 */
export const NCBI_GAP_MS = 350;

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export async function fetchJson(url: string, timeoutMs = 8000): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    // Network failure, timeout, or malformed JSON. Callers turn this into
    // 'unchecked' — never into a verdict about the citation.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Injectable for tests; production passes nothing and uses the real fetch. */
export interface LookupDeps {
  getJson?: (url: string) => Promise<any | null>;
  delay?: (ms: number) => Promise<void>;
}

const defaults: Required<LookupDeps> = { getJson: fetchJson, delay: sleep };

/** esummary for a known PMID. */
export async function byPmid(
  pmid: string,
  claimedTitle: string,
  deps: LookupDeps = {},
): Promise<CitationVerification> {
  const { getJson } = { ...defaults, ...deps };
  const data = await getJson(
    `${EUTILS}/esummary.fcgi?db=pubmed&id=${encodeURIComponent(pmid)}&retmode=json`,
  );
  if (!data) return { status: 'unchecked', source: 'pubmed', pmid };

  // NCBI reports an unknown id as a result entry carrying `error`, with HTTP
  // 200 — not as a 404. Treating only the HTTP status as authoritative would
  // mark every bad PMID 'unchecked' and hide exactly what we are looking for.
  const record = data?.result?.[pmid];
  if (!record || record.error) return { status: 'not_found', source: 'pubmed', pmid };

  return gradeMatch(claimedTitle, record.title, 'pubmed', { pmid });
}

/** Crossref lookup for a known DOI. */
export async function byDoi(
  doi: string,
  claimedTitle: string,
  deps: LookupDeps = {},
): Promise<CitationVerification> {
  const { getJson } = { ...defaults, ...deps };
  const data = await getJson(`${CROSSREF}/${encodeURIComponent(doi)}`);
  if (!data) return { status: 'unchecked', source: 'crossref', doi };

  // Crossref titles are an array; works with no title at all do exist.
  const title = Array.isArray(data?.message?.title) ? data.message.title[0] : undefined;
  if (typeof title !== 'string' || !title.trim()) {
    return { status: 'not_found', source: 'crossref', doi };
  }

  return gradeMatch(claimedTitle, title, 'crossref', { doi });
}

/**
 * Title search, for citations carrying no usable identifier.
 *
 * Two hops: esearch for candidate PMIDs, then esummary to read the title back.
 * Only the first hit is graded — a phrase-scoped title search returning
 * something other than the paper asked for is not evidence for that paper.
 */
export async function byTitle(
  claimedTitle: string,
  deps: LookupDeps = {},
): Promise<CitationVerification> {
  const { getJson, delay } = { ...defaults, ...deps };
  const term = encodeURIComponent(pubmedTitleQuery(claimedTitle));
  const search = await getJson(`${EUTILS}/esearch.fcgi?db=pubmed&retmode=json&retmax=1&term=${term}`);
  if (!search) return { status: 'unchecked', source: 'pubmed' };

  const pmid = search?.esearchresult?.idlist?.[0];
  if (typeof pmid !== 'string' || !pmid) return { status: 'not_found', source: 'pubmed' };

  await delay(NCBI_GAP_MS);
  return byPmid(pmid, claimedTitle, deps);
}

/** Picks the strongest identifier available and resolves against it. */
export async function verifyCitation(
  citation: Citation,
  deps: LookupDeps = {},
): Promise<CitationVerification> {
  if (!citation?.title?.trim()) return { status: 'unchecked' };

  const pmid = extractPmid(citation.url);
  if (pmid) return byPmid(pmid, citation.title, deps);

  // DOIs turn up in the free-text source string as often as in the URL.
  const doi = extractDoi(citation.url) ?? extractDoi(citation.source);
  if (doi) return byDoi(doi, citation.title, deps);

  return byTitle(citation.title, deps);
}
