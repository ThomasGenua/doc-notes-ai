// @vitest-environment jsdom
//
// This module reaches the Supabase client through its import graph, and the
// client reads localStorage at construction. Only this file needs a DOM; the
// suite otherwise runs in node.
import { describe, it, expect } from 'vitest';
import {
  citationHref,
  summarizeVerification,
  VERIFICATION_PRESENTATION,
  type Citation,
} from './citations';

const MODEL_URL = 'https://example.com/what-the-model-said';

describe('citationHref', () => {
  it('prefers the registry record over the model\'s URL once resolved', () => {
    expect(
      citationHref({
        title: 'x',
        url: MODEL_URL,
        verification: { status: 'verified', pmid: '33369367' },
      }),
    ).toBe('https://pubmed.ncbi.nlm.nih.gov/33369367/');

    expect(
      citationHref({
        title: 'x',
        url: MODEL_URL,
        verification: { status: 'verified', doi: '10.1056/NEJMoa2024816' },
      }),
    ).toBe('https://doi.org/10.1056/NEJMoa2024816');
  });

  it('links a mismatch to the record it actually resolves to', () => {
    // The point of showing a mismatch is that the clinician can see which
    // paper the identifier really points at, so the registry link is the
    // useful one here even though the citation is wrong.
    expect(
      citationHref({
        title: 'x',
        url: MODEL_URL,
        verification: { status: 'mismatch', pmid: '1', resolvedTitle: 'Another paper' },
      }),
    ).toBe('https://pubmed.ncbi.nlm.nih.gov/1/');
  });

  it('does not build a registry link from an identifier that did not resolve', () => {
    // not_found means the lookup came back empty for that id. Rewriting the
    // citation's link to point at it anyway sends the clinician to a dead
    // page and implies the identifier is authoritative.
    expect(
      citationHref({
        title: 'x',
        url: MODEL_URL,
        verification: { status: 'not_found', pmid: '99999999' },
      }),
    ).toBe(MODEL_URL);

    expect(
      citationHref({
        title: 'x',
        url: MODEL_URL,
        verification: { status: 'not_found', doi: '10.1/nope' },
      }),
    ).toBe(MODEL_URL);
  });

  it('does not rewrite the link when the lookup could not be completed', () => {
    expect(
      citationHref({
        title: 'x',
        url: MODEL_URL,
        verification: { status: 'unchecked', pmid: '33369367' },
      }),
    ).toBe(MODEL_URL);
  });

  it('surfaces a recovered identifier for a citation that had no link', () => {
    // A title search can find a real PMID the model never supplied. That is
    // the one case where verification adds a link rather than replacing one.
    expect(
      citationHref({ title: 'x', verification: { status: 'verified', pmid: '33369367' } }),
    ).toBe('https://pubmed.ncbi.nlm.nih.gov/33369367/');
  });

  it('falls back to the citation URL, or nothing', () => {
    expect(citationHref({ title: 'x', url: MODEL_URL })).toBe(MODEL_URL);
    expect(citationHref({ title: 'x' })).toBeUndefined();
  });
});

describe('summarizeVerification', () => {
  const verified = (n: number): Citation[] =>
    Array.from({ length: n }, (_, i) => ({ title: `v${i}`, verification: { status: 'verified' as const } }));

  it('counts verified and problem citations', () => {
    const summary = summarizeVerification([
      ...verified(2),
      { title: 'a', verification: { status: 'mismatch' } },
      { title: 'b', verification: { status: 'not_found' } },
    ]);
    expect(summary).toMatchObject({ total: 4, verified: 2, problems: 2, checked: true });
  });

  it('does not count an unchecked citation as a problem', () => {
    // "Could not check" is not evidence against the source, so it must not
    // inflate the count of citations a clinician is being told to go and look
    // at themselves.
    const summary = summarizeVerification([
      ...verified(1),
      { title: 'a', verification: { status: 'unchecked' } },
    ]);
    expect(summary.problems).toBe(0);
    expect(summary.verified).toBe(1);
  });

  it('withholds the aggregate when only some citations were checked', () => {
    // Reporting "1/3 verified" when two were never looked at reads as two
    // failures. The per-citation badges stay accurate either way; it is the
    // headline that would mislead.
    const summary = summarizeVerification([
      ...verified(1),
      { title: 'a' },
      { title: 'b' },
    ]);
    expect(summary.checked).toBe(false);
  });

  it('reports nothing checked for an unverified list', () => {
    expect(summarizeVerification([{ title: 'a' }, { title: 'b' }]))
      .toMatchObject({ total: 2, verified: 0, problems: 0, checked: false });
  });

  it('handles an empty list', () => {
    expect(summarizeVerification([]))
      .toMatchObject({ total: 0, verified: 0, problems: 0, checked: false });
  });
});

describe('VERIFICATION_PRESENTATION', () => {
  it('never describes an unresolved citation as fabricated', () => {
    // Guidelines, book chapters and very recent papers legitimately fail to
    // resolve. A tool that cries wolf on those gets ignored when it matters.
    const wording = `${VERIFICATION_PRESENTATION.not_found.label} ${VERIFICATION_PRESENTATION.not_found.description}`;
    expect(wording.toLowerCase()).not.toMatch(/fabricat|invent|fake|made up/);
  });

  it('marks a mismatch as the strong signal', () => {
    expect(VERIFICATION_PRESENTATION.mismatch.tone).toBe('danger');
    expect(VERIFICATION_PRESENTATION.not_found.tone).toBe('warning');
    expect(VERIFICATION_PRESENTATION.unchecked.tone).toBe('neutral');
    expect(VERIFICATION_PRESENTATION.verified.tone).toBe('positive');
  });
});
