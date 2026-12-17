import { expect, it } from 'vitest';
import {
  addCitations,
  citationRis,
  compareCitations,
  flagged,
  quoteContext,
  quotePresent,
  usable,
  type LiteratureSource,
} from './literatureReview';

const study: LiteratureSource = {
  pmid: '345',
  title: 'Test paper',
  hash: 'a'.repeat(64),
  notices: [],
  journal: 'Example',
  date: '2026',
  url: 'https://invalid.invalid',
  authors: ['First', 'Second'],
  abstract: 'Participants enrolled in this study.',
  publicationTypes: [],
  pmcid: null,
  openAccessExcerpt: 'Supplemental text.',
  evidenceTier: 'observational_or_other',
};

it('stores unique citation metadata across searches, preserving a star but reopening changed studies', () => {
  const original = addCitations([], [study, study]);
  expect(original).toEqual([
    { pmid: '345', title: 'Test paper', hash: study.hash, read: false, starred: false },
  ]);
  const prior = [{ ...original[0], read: true, starred: true }];
  expect(addCitations(prior, [study])[0]).toBe(prior[0]);
  expect(addCitations(prior, [{ ...study, hash: 'new' }])).toEqual([
    { ...prior[0], hash: 'new', read: false },
  ]);
});
it('verifies saved passages against the cited record without treating changed wording as a match', () => {
  expect(quotePresent(study, 'Participants  enrolled')).toBe(true);
  expect(quotePresent(study, 'Supplemental text.')).toBe(true);
  expect(quotePresent(study, 'Supplemental text.', 'abstract')).toBe(false);
  expect(quoteContext(study, 'enrolled', 'abstract')).toEqual({
    type: 'abstract',
    before: 'Participants ',
    match: 'enrolled',
    after: ' in this study.',
  });
  const excerpt = { pmid: study.pmid, quote: study.abstract, sourceType: 'pmc_oa' as const };
  expect(compareCitations([study], [study], [excerpt])[0].missingQuote).toBe(true);
  expect(quotePresent(study, 'Participants not enrolled')).toBe(false);
  expect(quotePresent(study, ' ')).toBe(false);
  const claims = [{ pmid: study.pmid, quote: 'Supplemental text.' }];
  expect(compareCitations([study], [study], claims)).toEqual([]);
  expect(compareCitations([study], [{ ...study, openAccessExcerpt: null }], claims)).toEqual([
    { pmid: '345', missingQuote: true, notice: false, changed: false },
  ]);
  expect(compareCitations([study], [], claims)[0]).toMatchObject({ changed: true, missingQuote: true });
});
it('excludes empty and flagged records from collections, export, and verified quotations', () => {
  for (const patch of [
    { publicationTypes: ['Retracted Publication'] },
    { publicationTypes: ['Corrected and Republished Article'] },
    { notices: ['EIN: Erratum'] },
  ]) {
    const source = { ...study, ...patch };
    expect(flagged(source)).toBe(true);
    expect(usable(source)).toBe(false);
    expect(quotePresent(source, source.abstract)).toBe(false);
    expect(citationRis([source])).toBe('');
    expect(addCitations([], [source])).toEqual([]);
    expect(compareCitations([study], [source], [])[0].notice).toBe(true);
  }
  expect(usable({ ...study, abstract: ' ' })).toBe(false);
});
it('writes canonical RIS citations without allowing a title to inject new tags', () => {
  const data = citationRis([{ ...study, title: 'Test\r\nUR  - fake\nER  -' }]);
  expect(data.match(/^UR {2}- /gm)).toHaveLength(1);
  expect(data).toContain('UR  - https://pubmed.ncbi.nlm.nih.gov/345/');
  expect(data).not.toContain('invalid.invalid');
  expect(data.match(/^ER {2}-/gm)).toHaveLength(1);
  expect(data.match(/^AU {2}-/gm)).toHaveLength(2);
  expect(citationRis([{ ...study, pmid: '../injected' }])).toBe('');
});
