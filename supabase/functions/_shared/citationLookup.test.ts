import { describe, it, expect } from 'vitest';
import { byPmid, byDoi, byTitle, verifyCitation, type LookupDeps } from './citationLookup.ts';

/**
 * These payloads are written against the documented PubMed E-utilities and
 * Crossref response shapes rather than captured from live calls — both hosts
 * are unreachable from the environment this was developed in. They are
 * therefore a check that the parser handles the shapes it was written for, not
 * proof that those are the shapes the services return.
 *
 * That limitation is why every path here degrades to 'unchecked' rather than
 * to a verdict: if a shape is wrong, the failure should read as "we could not
 * check this" and not as "the AI invented this citation".
 */

const TITLE = 'Dapagliflozin in Patients with Chronic Kidney Disease';

/** Records requested URLs and replays canned payloads. */
function stub(routes: Array<[RegExp, unknown]>) {
  const urls: string[] = [];
  const deps: LookupDeps & { urls: string[] } = {
    urls,
    delay: async () => {},
    getJson: async (url: string) => {
      urls.push(url);
      for (const [pattern, payload] of routes) if (pattern.test(url)) return payload;
      return null;
    },
  };
  return deps;
}

const offline: LookupDeps = { getJson: async () => null, delay: async () => {} };

describe('byPmid', () => {
  it('verifies a matching esummary record', async () => {
    const deps = stub([[/esummary/, { result: { '33369367': { uid: '33369367', title: TITLE } } }]]);
    const v = await byPmid('33369367', TITLE, deps);
    expect(v).toMatchObject({ status: 'verified', pmid: '33369367', source: 'pubmed' });
    expect(deps.urls[0]).toContain('id=33369367');
    expect(deps.urls[0]).toContain('db=pubmed');
  });

  it('treats NCBI\'s in-body error as not_found', async () => {
    // NCBI answers an unknown id with HTTP 200 and an `error` key rather than
    // a 404. Trusting the status alone would mark every bad PMID 'unchecked'
    // and hide precisely the case this feature exists to surface.
    const deps = stub([[/esummary/, { result: { '99999999': { error: 'cannot get document summary' } } }]]);
    expect((await byPmid('99999999', TITLE, deps)).status).toBe('not_found');
  });

  it('flags a real id resolving to a different paper', async () => {
    const deps = stub([[/esummary/, { result: { '1': { title: 'Vitamin D and Fracture Prevention' } } }]]);
    const v = await byPmid('1', TITLE, deps);
    expect(v.status).toBe('mismatch');
    expect(v.resolvedTitle).toBe('Vitamin D and Fracture Prevention');
  });

  it('reports a transport failure as unchecked, never as a verdict', async () => {
    const v = await byPmid('33369367', TITLE, offline);
    expect(v.status).toBe('unchecked');
    expect(v.pmid).toBe('33369367');
  });

  it('does not throw on an unrecognised payload', async () => {
    expect((await byPmid('5', TITLE, stub([[/esummary/, { unexpected: true }]]))).status)
      .toBe('not_found');
  });
});

describe('byDoi', () => {
  it('verifies against the Crossref title array', async () => {
    const deps = stub([[/crossref/, { message: { title: [TITLE] } }]]);
    const v = await byDoi('10.1056/NEJMoa2024816', TITLE, deps);
    expect(v).toMatchObject({ status: 'verified', source: 'crossref', doi: '10.1056/NEJMoa2024816' });
    expect(deps.urls[0]).toContain(encodeURIComponent('10.1056/NEJMoa2024816'));
  });

  it('does not trust a bare string where an array is documented', async () => {
    const deps = stub([[/crossref/, { message: { title: TITLE } }]]);
    expect((await byDoi('10.1/x', TITLE, deps)).status).toBe('not_found');
  });

  it('handles works with no title', async () => {
    const deps = stub([[/crossref/, { message: { title: [] } }]]);
    expect((await byDoi('10.1/x', TITLE, deps)).status).toBe('not_found');
  });

  it('reports a transport failure as unchecked', async () => {
    expect((await byDoi('10.1/x', TITLE, offline)).status).toBe('unchecked');
  });
});

describe('byTitle', () => {
  it('recovers a real id for a citation that carried none', async () => {
    const deps = stub([
      [/esearch/, { esearchresult: { idlist: ['33369367'] } }],
      [/esummary/, { result: { '33369367': { title: TITLE } } }],
    ]);
    const v = await byTitle(TITLE, deps);
    expect(v).toMatchObject({ status: 'verified', pmid: '33369367' });
    expect(deps.urls).toHaveLength(2);
    expect(deps.urls[0]).toContain(encodeURIComponent('[Title]'));
  });

  it('reports not_found when the search returns nothing', async () => {
    const deps = stub([[/esearch/, { esearchresult: { idlist: [] } }]]);
    expect((await byTitle(TITLE, deps)).status).toBe('not_found');
  });

  it('stays unchecked when the second hop fails', async () => {
    const deps = stub([[/esearch/, { esearchresult: { idlist: ['1'] } }]]);
    expect((await byTitle(TITLE, deps)).status).toBe('unchecked');
  });
});

describe('verifyCitation', () => {
  it('prefers a PMID over a DOI', async () => {
    const deps = stub([
      [/esummary/, { result: { '33369367': { title: TITLE } } }],
      [/crossref/, { message: { title: ['something else'] } }],
    ]);
    const v = await verifyCitation(
      {
        title: TITLE,
        url: 'https://pubmed.ncbi.nlm.nih.gov/33369367/',
        source: 'doi:10.1056/NEJMoa2024816',
      },
      deps,
    );
    expect(v.source).toBe('pubmed');
    expect(deps.urls.some((u) => u.includes('crossref'))).toBe(false);
  });

  it('uses a DOI found only in the free-text source string', async () => {
    const deps = stub([[/crossref/, { message: { title: [TITLE] } }]]);
    const v = await verifyCitation({ title: TITLE, source: 'NEJM 2020. doi:10.1056/NEJMoa2024816' }, deps);
    expect(v).toMatchObject({ status: 'verified', source: 'crossref' });
  });

  it('falls back to a title search when there is no identifier', async () => {
    const deps = stub([
      [/esearch/, { esearchresult: { idlist: ['33369367'] } }],
      [/esummary/, { result: { '33369367': { title: TITLE } } }],
    ]);
    expect((await verifyCitation({ title: TITLE }, deps)).status).toBe('verified');
  });

  it('does not hit the network for a citation with no title', async () => {
    const deps = stub([]);
    expect((await verifyCitation({ title: '   ' }, deps)).status).toBe('unchecked');
    expect(deps.urls).toHaveLength(0);
  });
});
