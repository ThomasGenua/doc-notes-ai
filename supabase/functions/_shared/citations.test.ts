import { describe, it, expect } from 'vitest';
import {
  normalizeTitle,
  titleSimilarity,
  extractPmid,
  extractDoi,
  gradeMatch,
  pubmedTitleQuery,
  hasDistinctiveConflict,
  TITLE_MATCH_THRESHOLD,
} from './citations.ts';

/** The rule gradeMatch applies: enough overlap AND no distinctive conflict. */
const samePaper = (a: string, b: string) =>
  titleSimilarity(a, b) >= TITLE_MATCH_THRESHOLD && !hasDistinctiveConflict(a, b);

const DAPA = 'Dapagliflozin in Patients with Chronic Kidney Disease';

describe('extractPmid', () => {
  it('reads an id from a PubMed URL', () => {
    expect(extractPmid('https://pubmed.ncbi.nlm.nih.gov/33301246/')).toBe('33301246');
    expect(extractPmid('https://pubmed.ncbi.nlm.nih.gov/33301246')).toBe('33301246');
    expect(extractPmid('http://PUBMED.NCBI.NLM.NIH.GOV/12345')).toBe('12345');
  });

  it('refuses digits from any other host', () => {
    // A year or volume misread as a PMID would resolve to a real but unrelated
    // paper, and the citation would then display as verified.
    expect(extractPmid('https://example.com/2021/some-article')).toBeUndefined();
    expect(extractPmid('https://doi.org/10.1056/NEJMoa2034577')).toBeUndefined();
    expect(extractPmid(undefined)).toBeUndefined();
    expect(extractPmid('')).toBeUndefined();
  });
});

describe('extractDoi', () => {
  it('reads a DOI from a URL or free text', () => {
    expect(extractDoi('https://doi.org/10.1056/NEJMoa2034577')).toBe('10.1056/NEJMoa2034577');
    expect(extractDoi('doi:10.1001/jama.2020.1585')).toBe('10.1001/jama.2020.1585');
  });

  it('strips trailing prose punctuation', () => {
    expect(extractDoi('See 10.1016/S0140-6736(20)31142-9.')).toBe('10.1016/S0140-6736(20)31142-9');
    expect(extractDoi('(10.1093/eurheartj/ehab368)')).toBe('10.1093/eurheartj/ehab368');
  });

  it('rejects non-DOIs', () => {
    expect(extractDoi('no identifier here')).toBeUndefined();
    expect(extractDoi('10.12/short')).toBeUndefined();
    expect(extractDoi(undefined)).toBeUndefined();
  });
});

describe('normalizeTitle', () => {
  it('drops stopwords and punctuation', () => {
    expect(normalizeTitle('The Effects of Aspirin: A Randomized Trial')).toEqual(['aspirin']);
    expect(normalizeTitle('!!! ???')).toEqual([]);
  });

  it('folds the variation that would split one paper into two', () => {
    expect(normalizeTitle('Brugada Syndrôme')).toEqual(['brugada', 'syndrome']);
    expect(normalizeTitle('Paediatric Anaemia')).toEqual(normalizeTitle('Pediatric Anemia'));
    expect(normalizeTitle('Outcomes')).toEqual(normalizeTitle('Outcome'));
  });
});

describe('title matching', () => {
  it('matches a title against itself', () => {
    expect(titleSimilarity(DAPA, DAPA)).toBe(1);
  });

  it('accepts a registry title that adds a subtitle or acronym', () => {
    expect(samePaper(DAPA, `${DAPA} (DAPA-CKD)`)).toBe(true);
    expect(samePaper('Dapagliflozin in Chronic Kidney Disease',
                     'Dapagliflozin in Chronic Kidney Disease: 2-Year Follow-up')).toBe(true);
  });

  it('ignores case and punctuation', () => {
    expect(samePaper(DAPA, 'DAPAGLIFLOZIN IN PATIENTS WITH CHRONIC KIDNEY DISEASE!')).toBe(true);
  });

  it('accepts British/American spelling variants', () => {
    expect(samePaper('Paediatric Anaemia Management Guidelines',
                     'Pediatric Anemia Management Guidelines')).toBe(true);
  });

  it('rejects a swapped drug name despite very high overlap', () => {
    // This is the case that makes overlap alone unsafe. The two titles share
    // three of four content words and score 0.75 by Dice — above any threshold
    // loose enough to accept the legitimate subtitle case above. Verifying a
    // fabricated citation against a real paper is worse than not checking.
    const swapped = 'Empagliflozin in Patients with Chronic Kidney Disease';
    expect(titleSimilarity(DAPA, swapped)).toBeGreaterThan(0.7);
    expect(samePaper(DAPA, swapped)).toBe(false);
  });

  it.each([
    ['Apixaban for Extended Treatment of Venous Thromboembolism',
     'Rivaroxaban for Extended Treatment of Venous Thromboembolism'],
    ['Semaglutide and Cardiovascular Outcomes in Obesity',
     'Tirzepatide and Cardiovascular Outcomes in Obesity'],
  ])('rejects the swap in "%s"', (a, b) => {
    expect(samePaper(a, b)).toBe(false);
  });

  it('rejects unrelated titles', () => {
    expect(samePaper(DAPA, 'Effect of Metformin on Cardiovascular Outcomes')).toBe(false);
  });

  it('scores nothing for a title with no content words', () => {
    expect(titleSimilarity('', DAPA)).toBe(0);
    expect(titleSimilarity('The a of and', DAPA)).toBe(0);
  });

  it('is symmetric', () => {
    expect(titleSimilarity('a b c d', 'b c d e')).toBe(titleSimilarity('b c d e', 'a b c d'));
  });
});

describe('gradeMatch', () => {
  it('verifies an exact match', () => {
    const v = gradeMatch(DAPA, DAPA, 'pubmed', { pmid: '33369367' });
    expect(v).toMatchObject({ status: 'verified', source: 'pubmed', pmid: '33369367', similarity: 1 });
  });

  it('calls a real id pointing at another paper a mismatch, not a miss', () => {
    // This is the shape a hallucinated citation takes: a genuine identifier
    // attached to an invented reference. It is more misleading than a
    // citation that simply cannot be found, so it gets its own status.
    const v = gradeMatch('Vitamin D and Fracture Prevention', DAPA, 'pubmed', { pmid: '33369367' });
    expect(v.status).toBe('mismatch');
    expect(v.resolvedTitle).toBe(DAPA);
    expect(v.similarity!).toBeLessThan(TITLE_MATCH_THRESHOLD);
  });

  it('does not let high overlap override a distinctive conflict', () => {
    const v = gradeMatch('Empagliflozin in Patients with Chronic Kidney Disease', DAPA, 'pubmed', {
      pmid: '33369367',
    });
    expect(v.status).toBe('mismatch');
    expect(v.similarity!).toBeGreaterThan(0.7);
  });

  it('reports not_found when nothing resolved', () => {
    const v = gradeMatch(DAPA, undefined, 'crossref', { doi: '10.1056/x' });
    expect(v).toMatchObject({ status: 'not_found', doi: '10.1056/x' });
    expect(v.resolvedTitle).toBeUndefined();
  });
});

describe('pubmedTitleQuery', () => {
  it('quotes and scopes the search to the title field', () => {
    expect(pubmedTitleQuery('Aspirin and Stroke')).toBe('"Aspirin and Stroke"[Title]');
  });

  it('strips embedded quotes that would widen the search', () => {
    expect(pubmedTitleQuery('The "SPRINT" trial')).toBe('"The SPRINT trial"[Title]');
    expect(pubmedTitleQuery('  spaced   out  ')).toBe('"spaced out"[Title]');
  });
});
