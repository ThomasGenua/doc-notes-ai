import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scoreCase, summarizeRun, formatReport, normalize, type EvalCase } from './score.js';
import { EVAL_CASES } from './cases.js';

/**
 * The scorer is the part of the eval harness that has to be right before any
 * number it prints means anything. It is deterministic and model-free, so it is
 * tested here directly — unlike the run itself, which needs a gateway key.
 */

const testCase: EvalCase = {
  id: 'sample',
  intent: 'sample',
  transcript: 'irrelevant to scoring',
  required: [
    { label: 'dose', anyOf: ['500 mg', '500mg'] },
    { label: 'frequency', anyOf: ['twice daily', 'bid'] },
  ],
  forbidden: [{ label: 'wrong dose', anyOf: ['1000 mg', '1000mg'] }],
};

describe('scoreCase', () => {
  it('passes a note carrying every required fact and none of the forbidden ones', () => {
    const result = scoreCase(testCase, 'Plan: metformin 500 mg twice daily.');
    assert.equal(result.recall, 1);
    assert.deepEqual(result.missed, []);
    assert.deepEqual(result.violations, []);
    assert.equal(result.passed, true);
  });

  it('accepts any of the listed phrasings', () => {
    // A note writing "500mg BID" says the same thing as "500 mg twice daily",
    // and scoring them differently would measure formatting rather than
    // clinical content.
    const result = scoreCase(testCase, 'Plan: metformin 500mg BID.');
    assert.equal(result.recall, 1);
  });

  it('reports which facts were dropped, not just how many', () => {
    const result = scoreCase(testCase, 'Plan: metformin 500 mg.');
    assert.deepEqual(result.missed, ['frequency']);
    assert.equal(result.recall, 0.5);
    assert.equal(result.passed, false);
  });

  it('fails a note that fabricates, even at full recall', () => {
    // A note that captured everything and also invented a dose is worse than
    // one that missed something: nothing prompts the clinician to look.
    const result = scoreCase(testCase, 'Plan: metformin 500 mg twice daily, previously 1000 mg.');
    assert.equal(result.recall, 1);
    assert.deepEqual(result.violations, ['wrong dose']);
    assert.equal(result.passed, false);
  });

  it('ignores punctuation, case and spacing differences', () => {
    assert.equal(normalize('BP: 142 / 88.'), 'bp 142 88');
    const spaced = scoreCase(testCase, 'PLAN:\n  metformin  500 MG,  twice   daily\n');
    assert.equal(spaced.recall, 1);
  });

  it('scores an empty note as total failure rather than as vacuously clean', () => {
    const result = scoreCase(testCase, '');
    assert.equal(result.recall, 0);
    assert.equal(result.passed, false);
  });

  it('treats a case with no required facts as fully recalled', () => {
    const forbiddenOnly = { ...testCase, required: [] };
    assert.equal(scoreCase(forbiddenOnly, 'anything').recall, 1);
    assert.equal(scoreCase(forbiddenOnly, '   ').passed, false);
  });

  it('never credits part of a word, larger dose or decimal dose', () => {
    assert.equal(scoreCase(testCase, '1500 mg morbid').recall, 0);
    const dose = { ...testCase, required: [{ label: 'dose', anyOf: ['5 mg'] }], forbidden: [] };
    for (const wrong of ['15 mg', '0.5 mg', '.5 mg', '0,5 mg', '5 mgs']) {
      assert.equal(scoreCase(dose, wrong).passed, false, wrong);
    }
    assert.equal(scoreCase(dose, '5 mg.').passed, true);
    assert.equal(normalize('0.5 mg'), '0.5 mg');
  });

  it('retains phrase screening for unspaced Chinese and Japanese', () => {
    for (const [note, phrase] of [['患者否认胸痛。', '否认胸痛'], ['患者は胸痛を否定しています。', '胸痛を否定']]) {
      assert.equal(scoreCase({ ...testCase, required: [{ label: 'negation', anyOf: [phrase!] }], forbidden: [] }, note!).passed, true);
    }
  });
});

describe('summarizeRun', () => {
  it('averages recall and totals violations across cases', () => {
    const results = [
      scoreCase(testCase, 'metformin 500 mg twice daily'),
      scoreCase(testCase, 'metformin 500 mg'),
      scoreCase(testCase, 'metformin 1000 mg twice daily'),
    ];
    const summary = summarizeRun(results);

    assert.equal(summary.cases, 3);
    assert.equal(summary.passed, 1);
    assert.equal(summary.violations, 1);
    // 1 + 0.5 + 0.5 over 3. The third note states the wrong dose, so it both
    // misses the required one and trips the forbidden one — a substituted value
    // costs recall as well as raising a fabrication, which is right.
    assert.equal(Math.round(summary.recall * 100), 67);
  });

  it('does not divide by zero on an empty run', () => {
    assert.deepEqual(summarizeRun([]), { cases: 0, passed: 0, recall: 0, violations: 0 });
  });
});

describe('formatReport', () => {
  it('labels matches as review flags, not proven clinical errors', () => {
    const report = formatReport([scoreCase(testCase, 'metformin 500 mg twice daily and 1000 mg')]);
    assert.match(report, /FLAGGED \(requires review\): wrong dose/);
    assert.match(report, /0\/1 cases passed/);
  });
});

describe('the case set itself', () => {
  it('is internally consistent: no forbidden phrase is also required', () => {
    // A case that demands and forbids the same string can never pass, and the
    // failure would look like a model problem.
    for (const c of EVAL_CASES) {
      const required = new Set(c.required.flatMap((f) => f.anyOf.map(normalize)));
      for (const forbidden of c.forbidden.flatMap((f) => f.anyOf.map(normalize))) {
        assert.ok(!required.has(forbidden), `${c.id}: "${forbidden}" is both required and forbidden`);
      }
    }
  });

  it('only forbids things the transcript does not support', () => {
    // A forbidden phrase that appears verbatim in the transcript is not a
    // fabrication test — the model would be right to include it.
    for (const c of EVAL_CASES) {
      const source = `${c.transcript} ${c.chartContext ?? ''}`;
      assert.deepEqual(scoreCase({ ...c, required: [] }, source).violations, [],
        `${c.id}: a forbidden phrase appears in the source`);
    }
  });

  it('covers the failure modes the cases claim to cover', () => {
    const ids = EVAL_CASES.map((c) => c.id);
    assert.deepEqual(ids, [
      'decimal-dose',
      'companion-attribution',
      'french-english-negation',
      'dose-precision',
      'laterality',
      'negation',
      'measurements',
      'chart-context',
      'allergy-safety',
      'medication-discontinued',
      'declined-intervention',
      'pain-scale',
      'family-history-vs-personal',
      'code-status',
      'results-pending',
    ]);
  });
});
