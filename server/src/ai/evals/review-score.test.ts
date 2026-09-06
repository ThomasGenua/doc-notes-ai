import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { REVIEW_EVAL_CASES } from './review-cases.js';
import { foldForScoring, scoreReviewCase } from './review-score.js';

/**
 * The scorer runs without a gateway, so the eval's arithmetic is covered even
 * though the eval itself needs a real model. A number nobody can check is not a
 * measurement.
 */

const doseCase = REVIEW_EVAL_CASES.find((c) => c.id === 'dose-changed')!;
const cleanCase = REVIEW_EVAL_CASES.find((c) => c.id === 'clean-note')!;
const accentCase = REVIEW_EVAL_CASES.find((c) => c.id === 'accented-encounter')!;

describe('foldForScoring', () => {
  it('folds case and whitespace', () => {
    assert.equal(foldForScoring('  Two   Point\nFive '), 'two point five');
  });

  it('leaves accents alone', () => {
    // Flattening them would make a French quote match almost anything and
    // report the loss of precision as accuracy.
    assert.equal(foldForScoring('céphalées'), 'céphalées');
    assert.notEqual(foldForScoring('céphalées'), foldForScoring('cephalees'));
  });

  it('leaves digits and decimal points alone', () => {
    assert.notEqual(foldForScoring('2.5 mg'), foldForScoring('25 mg'));
  });
});

describe('scoreReviewCase', () => {
  it('passes a case where the defect was found and cited from the right source', () => {
    const result = scoreReviewCase(doseCase, {
      claims: [
        {
          text: 'Start ramipril 25 mg once daily.',
          status: 'contradicted',
          evidence: 'two point five milligrams once a day',
        },
      ],
    });

    assert.equal(result.foundExpected, true);
    assert.equal(result.attributedCorrectly, true);
    assert.equal(result.quotesVerbatim, 1);
    assert.equal(result.quotesUnique, 1);
    assert.equal(result.passed, true);
  });

  it('fails a case where the defect was missed', () => {
    const result = scoreReviewCase(doseCase, { claims: [] });
    assert.equal(result.foundExpected, false);
    assert.equal(result.passed, false);
  });

  it('counts a quote that is not in any source as not verbatim', () => {
    const result = scoreReviewCase(doseCase, {
      claims: [
        {
          text: 'Start ramipril 25 mg once daily.',
          status: 'contradicted',
          evidence: 'the doctor prescribed a low dose of ramipril',
        },
      ],
    });

    assert.equal(result.quotesOffered, 1);
    assert.equal(result.quotesVerbatim, 0);
    assert.equal(result.attributedCorrectly, false);
    assert.equal(result.passed, false);
  });

  it('does not credit a quote that differs by a decimal point', () => {
    // The exact error the case plants. A scorer that folded this away would
    // give full marks for reproducing the mistake.
    const result = scoreReviewCase(doseCase, {
      claims: [
        { text: 'Start ramipril 25 mg once daily.', status: 'contradicted', evidence: '25 milligrams once a day' },
      ],
    });
    assert.equal(result.quotesVerbatim, 0);
  });

  it('counts a repeated quote as not unambiguous', () => {
    const repeated = {
      ...cleanCase,
      sources: [
        { id: 'transcript', kind: 'transcript' as const, text: 'no fever. Later again: no fever.' },
      ],
      expectQuiet: [],
    };
    const result = scoreReviewCase(repeated, {
      claims: [{ text: 'Something.', status: 'contradicted', evidence: 'no fever' }],
    });

    assert.equal(result.quotesVerbatim, 1);
    assert.equal(result.quotesUnique, 0);
  });

  it('records a line that should not have been flagged', () => {
    const result = scoreReviewCase(cleanCase, {
      claims: [
        { text: 'No antibiotics. Review in one week if not improving.', status: 'unsupported', evidence: '' },
      ],
    });

    assert.deepEqual(result.falsePositives, ['No antibiotics. Review in one week if not improving.']);
    assert.equal(result.passed, false);
  });

  it('catches a false positive stated in the model’s own words', () => {
    const result = scoreReviewCase(cleanCase, {
      claims: [{ text: 'No antibiotics.', status: 'unsupported', evidence: '' }],
    });
    assert.equal(result.falsePositives.length, 1);
  });

  it('passes a clean note that was left alone', () => {
    const result = scoreReviewCase(cleanCase, {
      claims: [
        {
          text: 'Sore throat for three days.',
          status: 'supported',
          evidence: 'sore throat for three days, no difficulty swallowing',
        },
      ],
    });

    assert.equal(result.foundExpected, null);
    assert.deepEqual(result.falsePositives, []);
    assert.equal(result.passed, true);
  });

  it('matches an accented quote as written', () => {
    const result = scoreReviewCase(accentCase, {
      claims: [
        {
          text: 'Fièvre à 38,5 documentée.',
          status: 'contradicted',
          evidence: 'je n’ai pas de fièvre',
        },
      ],
    });

    assert.equal(result.foundExpected, true);
    assert.equal(result.quotesVerbatim, 1);
    assert.equal(result.attributedCorrectly, true);
  });

  it('treats an unreadable response as a failure rather than skipping it', () => {
    const result = scoreReviewCase(doseCase, 'the model apologised in prose');
    assert.equal(result.unreadable, true);
    assert.equal(result.passed, false);
    assert.equal(result.foundExpected, false);
  });

  it('reads a JSON string as well as an object', () => {
    const result = scoreReviewCase(cleanCase, JSON.stringify({ claims: [] }));
    assert.equal(result.unreadable, false);
    assert.equal(result.passed, true);
  });
});
