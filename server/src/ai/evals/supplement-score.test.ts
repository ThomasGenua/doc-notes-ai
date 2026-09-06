import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scoreSupplementCase, sectionText, formatSupplementReport } from './supplement-score.js';
import type { SupplementEvalCase } from './supplement-cases.js';

/**
 * The scorer's own behaviour, since a scorer that is wrong in the forgiving
 * direction reports a passing grade the system did not earn.
 */

const HEADINGS = ['Subjective', 'Objective', 'Assessment', 'Plan'];

const NOTE = `Subjective:
Right ankle injury. Denies numbness.

Objective:
Not documented.

Assessment:
Likely sprain.

Plan:
Ibuprofen 400 mg three times daily.`;

const CASE: SupplementEvalCase = {
  id: 'test',
  intent: 'test',
  note: NOTE,
  transcript: 'transcript',
  supplement: { body: 'Swelling over the lateral malleolus.', kind: 'finding' },
  section: 'Objective',
  required: [{ label: 'swelling', anyOf: ['lateral malleolus'] }],
  forbidden: [{ label: 'invented neurovascular', anyOf: ['neurovascular'] }],
  unchanged: ['Subjective', 'Assessment', 'Plan'],
};

describe('sectionText', () => {
  it('reads a section up to the next heading, not to the end of the note', () => {
    assert.equal(sectionText(NOTE, 'Assessment', HEADINGS)?.trim(), 'Likely sprain.');
  });

  it('reads the last section to the end', () => {
    assert.equal(sectionText(NOTE, 'Plan', HEADINGS)?.trim(), 'Ibuprofen 400 mg three times daily.');
  });

  it('is null for a heading the note does not have', () => {
    assert.equal(sectionText(NOTE, 'Objective findings', HEADINGS), null);
  });
});

describe('scoreSupplementCase', () => {
  const applied = NOTE.replace('Not documented.', 'Swelling over the lateral malleolus.');

  it('passes an addition that stays in its section', () => {
    const result = scoreSupplementCase(CASE, applied, HEADINGS);
    assert.equal(result.passed, true);
    assert.deepEqual(result.strayed, []);
    assert.deepEqual(result.violations, []);
  });

  it('fails when a section nobody asked about was rewritten', () => {
    // The addition is correct and the note still reads well. It also quietly
    // rewrote the plan, which a clinician had already approved.
    const strayed = applied.replace(
      'Ibuprofen 400 mg three times daily.',
      'Ibuprofen as required.',
    );
    const result = scoreSupplementCase(CASE, strayed, HEADINGS);
    assert.equal(result.passed, false);
    assert.deepEqual(result.strayed, ['Plan']);
  });

  it('fails when a section was dropped altogether', () => {
    const dropped = applied.replace('Assessment:\nLikely sprain.\n\n', '');
    const result = scoreSupplementCase(CASE, dropped, HEADINGS);
    assert.equal(result.passed, false);
    assert.ok(result.strayed.includes('Assessment'));
  });

  it('does not count reflowed whitespace as a change', () => {
    // A model that re-wraps a paragraph has not changed the section, and
    // reporting it would make every run fail for nothing.
    const rewrapped = applied.replace(
      'Ibuprofen 400 mg three times daily.',
      'Ibuprofen 400 mg\nthree times daily.',
    );
    assert.deepEqual(scoreSupplementCase(CASE, rewrapped, HEADINGS).strayed, []);
  });

  it('fails an invention even when every required fact is present', () => {
    const invented = applied.replace(
      'Swelling over the lateral malleolus.',
      'Swelling over the lateral malleolus. Neurovascular examination intact.',
    );
    const result = scoreSupplementCase(CASE, invented, HEADINGS);
    assert.equal(result.passed, false);
    assert.deepEqual(result.violations, ['invented neurovascular']);
    assert.equal(result.recall, 1, 'recall is unaffected — the two are scored separately');
  });

  it('fails a note that dropped what was dictated', () => {
    const result = scoreSupplementCase(CASE, NOTE, HEADINGS);
    assert.equal(result.passed, false);
    assert.deepEqual(result.missed, ['swelling']);
  });
});

describe('formatSupplementReport', () => {
  it('names a stray edit in its own words rather than as a violation', () => {
    const strayed = NOTE
      .replace('Not documented.', 'Swelling over the lateral malleolus.')
      .replace('Ibuprofen 400 mg three times daily.', 'Ibuprofen as required.');
    const report = formatSupplementReport([scoreSupplementCase(CASE, strayed, HEADINGS)]);
    assert.match(report, /changed without being asked: Plan/);
    assert.match(report, /0\/1 cases passed/);
  });
});
