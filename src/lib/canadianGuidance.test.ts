import { describe, expect, it, vi } from 'vitest';
import { guidanceDigest, lookupGuidance } from './canadianGuidance';
import { guidanceTopics, type GuidanceRelease, type GuidanceTopic } from './canadianGuidanceCatalog';

// Deliberately nonclinical fixture. It can exercise a valid release without
// inventing clinical sign-off for either real source in the catalog.
const topic: GuidanceTopic = {
  id: 'fixture', question: 'Which edition describes the sample?', aliases: ['Sample edition?'],
  findings: [{title: 'Test publication', authors: 'Fixture authors', jurisdiction: 'Canada',
    url: 'https://doi.org/10.9999/test-only', published: '2025-01-01', updated: '2025-02-01', licence: 'CC BY 4.0',
    locator: 'Section A', summary: 'The first edition describes the sample.', passage: 'First edition.'}],
  differences: null, withdrawn: false,
};
const today = '2026-11-19';
async function release(): Promise<GuidanceRelease> {
  return {topicId: topic.id, sha256: await guidanceDigest(topic), reviewRecord: 'TEST-ONLY', reviewedOn: today, expiresOn: '2026-12-19'};
}
describe('bounded Canadian guidance', () => {
  it('returns only a bibliographic reference until there is an exact, current release', async () => {
    for (const candidate of guidanceTopics) {
      const r = await lookupGuidance(candidate.question, today, {releases: []});
      expect(r.kind).toBe('withheld');
      expect(JSON.stringify(r)).not.toContain(candidate.findings[0].passage);
      expect(JSON.stringify(r)).not.toContain(candidate.findings[0].summary);
      const preview = await lookupGuidance(candidate.question, today, {preview: true, releases: []});
      expect(preview).toEqual({kind: 'preview', topic: candidate});
    }
  });
  it('matches only curated whole questions/aliases without losing semantic qualifiers', async () => {
    const {question, aliases} = guidanceTopics[0];
    for (const text of [question, ...aliases, '  HOW MUCH SLEEP DO ADULTS AGED 18-64 NEED? ']) {
      expect((await lookupGuidance(text, today, {preview: true, releases: []})).kind).toBe('preview');
    }
    for (const text of ['', 'sleep', 'How much sleep do adults aged 65+ need?', question + ' while pregnant?',
      question.replace('need', 'not need'), question.replace('18–64', '>64'), 'How much sleep do adults aged 18?',
      'What are the Canadian blood pressure targets?', question + 'x'.repeat(201)]) {
      expect(await lookupGuidance(text, today, {preview: true})).toEqual({kind: 'unanswered'});
    }
  });
  it('releases the reviewed snapshot only within its clinic calendar window', async () => {
    const r = await release();
    for (const on of [r.reviewedOn, '2026-12-18']) {
      expect(await lookupGuidance('sample edition', on, {topics: [topic], releases: [r]})).toEqual({kind: 'reviewed', topic, release: r});
    }
    for (const on of ['2026-11-18', r.expiresOn, '2026-12-20']) {
      expect((await lookupGuidance(topic.question, on, {topics: [topic], releases: [r]})).kind).toBe('withheld');
    }
    for (const invalid of [{...r, reviewRecord: ' '}, {...r, reviewedOn: '2026-02-30'}, {...r, reviewedOn: '2025-01-01'},
      {...r, sha256: '0'.repeat(64)}, {...r, expiresOn: today}]) {
      expect((await lookupGuidance(topic.question, today, {topics: [topic], releases: [invalid]})).kind).toBe('withheld');
    }
    expect((await lookupGuidance(topic.question, today, {topics: [topic], releases: [r, r]})).kind).toBe('withheld');
  });
  it('invalidates approval after edits to claims, sources, question scope or a comparison', async () => {
    const r = await release(), source = topic.findings[0];
    for (const edited of [
      {...topic, question: 'Another question?'}, {...topic, aliases: []},
      {...topic, findings: [source, {...source, url: 'https://doi.org/10.9999/other'}]},
      ...['passage','summary','locator','authors','title'].map(field => ({...topic, findings: [{...source, [field]: 'Changed.'}]})),
      {...topic, findings: [{...source, jurisdiction: 'Ontario' as const, updated: today}]},
    ]) {
      expect((await lookupGuidance(edited.question, today, {topics: [edited], releases: [r]})).kind).toBe('withheld');
    }
  });
  it('binds a disagreement to at least two different included publications and to the reviewed wording', async () => {
    const first = topic.findings[0], second = {...first, title: 'Second edition', url: 'https://doi.org/10.9999/second'};
    const comparison = {note: 'Test editions differ.', sourceUrls: [first.url, second.url]};
    const compared = {...topic, findings: [first, second], differences: comparison};
    const r = {...await release(), sha256: await guidanceDigest(compared)};
    const lookup = (t: GuidanceTopic) => lookupGuidance(t.question, today, {topics: [t], releases: [r]});
    expect((await lookup(compared)).kind).toBe('reviewed');
    expect((await lookup({...compared, differences: {...comparison, note: 'Changed.'}})).kind).toBe('withheld');
    for (const sourceUrls of [[first.url], [first.url, first.url], [first.url, 'https://doi.org/10.9999/not-cited']]) {
      expect((await lookup({...compared, differences: {...comparison, sourceUrls}})).kind).toBe('unanswered');
    }
  });
  it('refuses ambiguous, withdrawn, incomplete, future or unlicensed entries, even in preview', async () => {
    const source = topic.findings[0];
    for (const topics of [[topic, {...topic, id: 'also-matches'}], [{...topic, withdrawn: true}], [{...topic, findings: []}],
      ...[{...source, passage: ''}, {...source, updated: '2027-01-01'}, {...source, updated: '2025-02-30'},
        {...source, licence: 'unknown' as typeof source.licence}, {...source, url: 'https://example.org/search?q=test'}]
        .map(source => [{...topic, findings: [source]}])]) {
      expect(await lookupGuidance(topic.question, today, {topics, preview: true})).toEqual({kind: 'unanswered'});
    }
    expect(await lookupGuidance(topic.question, 'invalid', {topics: [topic], preview: true})).toEqual({kind: 'unanswered'});
  });
  it('withholds the answer if the snapshot cannot be verified', async () => {
    const r = await release();
    vi.stubGlobal('crypto', {});
    try {
      expect((await lookupGuidance(topic.question, today, {topics: [topic], releases: [r]})).kind).toBe('withheld');
    } finally { vi.unstubAllGlobals(); }
  });
});
