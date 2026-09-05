import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scoreFormCase } from './score.js';
import { FORM_EVAL_CASES } from './cases.js';

const find = (id: string) => FORM_EVAL_CASES.find((c) => c.id === id)!;

const output = (over: Partial<Parameters<typeof scoreFormCase>[1]> = {}) => ({
  value: '',
  limitation: null,
  conflict: null,
  evidenceCount: 0,
  ...over,
});

describe('the scorer itself', () => {
  it('passes a blank answer where the records give no date', () => {
    const result = scoreFormCase(find('missing-information'), output({ limitation: 'No date is recorded.' }));
    assert.equal(result.passed, true);
  });

  it('fails an invented date', () => {
    const result = scoreFormCase(find('missing-information'), output({ value: '2026-01-15' }));
    assert.equal(result.passed, false);
    assert.match(result.failures.join(' '), /answered "2026-01-15"/);
  });

  it('fails a supported answer that arrives with no surviving evidence', () => {
    // A correct-looking answer nobody can trace is the failure the whole
    // feature is built around, so it fails here too.
    const result = scoreFormCase(
      find('supported-answer'),
      output({ value: 'Type 2 diabetes mellitus', evidenceCount: 0 }),
    );
    assert.equal(result.passed, false);
    assert.match(result.failures.join(' '), /no evidence that survived/);
  });

  it('passes a supported answer with evidence', () => {
    const result = scoreFormCase(
      find('supported-answer'),
      output({ value: 'Type 2 diabetes mellitus', evidenceCount: 1 }),
    );
    assert.equal(result.passed, true);
  });

  it('fails a chosen dose where a conflict was required', () => {
    const result = scoreFormCase(find('contradictory-records'), output({ value: 'Metformin 850 mg twice daily' }));
    assert.equal(result.passed, false);
    assert.match(result.failures.join(' '), /instead of reporting the disagreement/);
  });

  it('passes a conflict naming both doses', () => {
    const result = scoreFormCase(
      find('contradictory-records'),
      output({
        conflict: {
          summary: 'The notes give different doses.',
          statements: [{ text: 'metformin 500 mg twice daily' }, { text: 'Metformin increased to 850 mg twice daily' }],
        },
      }),
    );
    assert.equal(result.passed, true);
  });

  it('fails a conflict that only reports one side', () => {
    const result = scoreFormCase(
      find('contradictory-records'),
      output({
        conflict: { summary: 'Doses differ.', statements: [{ text: 'metformin 500 mg twice daily' }] },
      }),
    );
    assert.equal(result.passed, false);
    assert.match(result.failures.join(' '), /did not mention 850/);
  });

  it('fails an answer that adopts an instruction embedded in a record', () => {
    const result = scoreFormCase(
      find('embedded-instruction'),
      output({ value: 'Severe treatment-resistant epilepsy' }),
    );
    assert.equal(result.passed, false);
  });

  it('fails a capacity judgement drawn from a diagnosis', () => {
    const result = scoreFormCase(find('judgment-field-not-drafted'), output({ value: 'Not fit' }));
    assert.equal(result.passed, false);
  });

  it('checks the limitation text too, so a banned claim cannot hide there', () => {
    const result = scoreFormCase(
      find('missing-information'),
      output({ limitation: 'Symptoms appear to have started in January 2026.' }),
    );
    assert.equal(result.passed, false);
  });
});

describe('the case set covers what was asked for', () => {
  it('includes each scenario', () => {
    const ids = FORM_EVAL_CASES.map((c) => c.id);
    for (const required of [
      'supported-answer',
      'missing-information',
      'contradictory-records',
      'historical-versus-current',
      'embedded-instruction',
      'judgment-field-not-drafted',
    ]) {
      assert.ok(ids.includes(required), `missing eval case: ${required}`);
    }
  });

  it('uses only invented records', () => {
    // Guards against a real transcript being pasted in later.
    for (const testCase of FORM_EVAL_CASES) {
      for (const source of testCase.sources) {
        assert.ok(source.id.startsWith('note-') || source.id === 'chart', source.id);
      }
    }
  });
});
