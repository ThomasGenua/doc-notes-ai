import type { ReadingEntry } from './api/database.types';

export type EvidenceTier = 'guideline' | 'systematic_review' | 'randomized_trial' | 'observational_or_other';
export interface LiteratureSource {
  pmid: string;
  title: string;
  journal: string;
  date: string;
  authors: string[];
  publicationTypes: string[];
  abstract: string;
  notices: string[];
  url: string;
  hash: string;
  pmcid: string | null;
  openAccessExcerpt: string | null;
  evidenceTier: EvidenceTier;
}

export type SavedCitation = Pick<LiteratureSource, 'pmid' | 'title' | 'hash'>;
export const citationUrl = (pmid: string) =>
  'https://pubmed.ncbi.nlm.nih.gov/' + encodeURIComponent(pmid) + '/';
export const flagged = (source: LiteratureSource) =>
  source.notices.length > 0 ||
  source.publicationTypes.some((t) =>
    /erratum|retract|expression of concern|corrected and republished/i.test(t),
  );
export const usable = (source: LiteratureSource) => Boolean(source.abstract?.trim()) && !flagged(source);

export function addCitations(entries: ReadingEntry[], incoming: LiteratureSource[]) {
  const result = new Map(entries.map((item) => [item.pmid, item]));
  for (const source of incoming.filter(usable)) {
    const existing = result.get(source.pmid);
    if (existing?.hash === source.hash) continue;
    result.set(source.pmid, {
      pmid: source.pmid,
      title: source.title.replace(/\s+/gu, ' ').trim().slice(0, 500),
      hash: source.hash,
      read: false,
      starred: existing?.starred ?? false,
    });
  }
  return [...result.values()];
}

const normalize = (text: string) => text.replace(/\s+/gu, ' ').trim();
export type PassageType = 'abstract' | 'pmc_oa';

// Preserve the origin if known. Earlier threads did not record it. In that
// case prefer the abstract and identify the section that matched this time.
export function quoteContext(source: LiteratureSource | undefined, quote: string, origin?: PassageType) {
  const needle = normalize(quote);
  if (!source || !usable(source) || !needle) return null;
  for (const type of ['abstract', 'pmc_oa'] as const) {
    if (origin && origin !== type) continue;
    const text = normalize(type === 'abstract' ? source.abstract : (source.openAccessExcerpt ?? ''));
    const start = text.indexOf(needle);
    if (start < 0) continue;
    const end = start + needle.length;
    return {
      type,
      before: (start > 360 ? '…' : '') + text.slice(Math.max(0, start - 360), start),
      match: text.slice(start, end),
      after: text.slice(end, end + 360) + (end + 360 < text.length ? '…' : ''),
    };
  }
  return null;
}

export function quotePresent(source: LiteratureSource | undefined, quote: string, origin?: PassageType) {
  return quoteContext(source, quote, origin) !== null;
}

export function compareCitations(
  old: SavedCitation[],
  current: LiteratureSource[],
  claims: { pmid: string; quote: string; sourceType?: PassageType }[],
) {
  const byId = new Map(current.map((s) => [s.pmid, s]));
  return old
    .map((s) => {
      const source = byId.get(s.pmid);
      return {
        pmid: s.pmid,
        changed: source?.hash !== s.hash,
        notice: !!source && flagged(source),
        missingQuote: claims.some((c) => c.pmid === s.pmid && !quotePresent(source, c.quote, c.sourceType)),
      };
    })
    .filter((r) => r.changed || r.notice || r.missingQuote);
}

// RIS is line oriented. PubMed fields may contain control characters or line
// breaks. Never allow a title to introduce a new tag or supply its own URL.
export function citationRis(sources: LiteratureSource[]) {
  const field = (tag: string, value: string) => tag + '  - ' + normalize(value.replace(/\p{Cc}/gu, ' '));
  return sources
    .filter((s) => usable(s) && /^[1-9]\d{0,8}$/.test(s.pmid))
    .map((s) =>
      [
        field('TY', 'JOUR'),
        field('TI', s.title),
        ...s.authors.map((a) => field('AU', a)),
        ...(s.journal ? [field('JO', s.journal)] : []),
        ...(s.date ? [field('Y1', s.date)] : []),
        field('DB', 'PubMed'),
        field('AN', s.pmid),
        field('UR', citationUrl(s.pmid)),
        'ER  -',
        '',
      ].join('\r\n'),
    )
    .join('\r\n');
}
