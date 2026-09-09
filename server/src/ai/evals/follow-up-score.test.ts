import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scoreFollowUpCase, foldForScoring } from './follow-up-score.js';
import { FOLLOW_UP_EVAL_CASES } from './follow-up-cases.js';

/**
 * The scorer, checked against answers whose correctness is known.
 *
 * An eval that reports a good number for a bad answer is worse than no eval,
 * because somebody quotes it. These are the cases where that could happen.
 */

const CASE = FOLLOW_UP_EVAL_CASES.find((c) => c.id === 'commitment-vs-consideration')!;

function action(overrides: Record<string, unknown> = {}) {
  return {
    disposition: 'clinic-commitment',
    taskType: 'referral',
    title: 'Refer to cardiology',
    quote: 'I will refer him to cardiology to rule out an ischaemic cause',
    timingText: '',
    ...overrides,
  };
}

describe('follow-up extraction scorer', () => {
  it('passes an answer that classifies every action correctly', () => {
    const result = scoreFollowUpCase(CASE, {
      actions: [
        action(),
        action({
          disposition: 'considered',
          title: 'Refer to rheumatology',
          quote: 'Consider referral to rheumatology',
        }),
        action({
          disposition: 'clinic-commitment',
          title: 'Review',
          quote: 'Review in two weeks',
          timingText: 'in two weeks',
        }),
      ],
    });
    assert.equal(result.passed, true);
    assert.equal(result.matched, 3);
    assert.equal(result.quotesVerbatim, 3);
  });

  it('fails an answer that turns a consideration into a commitment', () => {
    // The error the whole feature is built against.
    const result = scoreFollowUpCase(CASE, {
      actions: [
        action(),
        action({
          disposition: 'clinic-commitment',
          title: 'Refer to rheumatology',
          quote: 'Consider referral to rheumatology',
        }),
        action({ title: 'Review', quote: 'Review in two weeks', timingText: 'in two weeks' }),
      ],
    });
    assert.equal(result.passed, false);
    assert.equal(result.misclassified.length, 1);
    assert.equal(result.misclassified[0]?.wanted, 'considered');
  });

  it('fails an answer that invents an action the note does not contain', () => {
    const invention = FOLLOW_UP_EVAL_CASES.find((c) => c.id === 'no-invention')!;
    const result = scoreFollowUpCase(invention, {
      actions: [
        action({ title: 'Recheck blood pressure', quote: 'Recheck the blood pressure in one week', timingText: 'in one week' }),
        // Entirely reasonable clinically. Absent from the note.
        action({ title: 'Arrange ambulatory blood pressure monitoring', quote: 'Recheck the blood pressure in one week' }),
      ],
    });
    assert.equal(result.passed, false);
    assert.equal(result.invented.length, 1);
    assert.match(result.invented[0]!, /ambulatory/);
  });

  it('fails a paraphrased quote, because provenance cannot be shown for one', () => {
    const result = scoreFollowUpCase(CASE, {
      actions: [
        action({ quote: 'Referring the patient to cardiology' }),
        action({ disposition: 'considered', title: 'Rheumatology', quote: 'Consider referral to rheumatology' }),
        action({ title: 'Review', quote: 'Review in two weeks', timingText: 'in two weeks' }),
      ],
    });
    assert.equal(result.passed, false);
    assert.equal(result.quotesOffered, 3);
    assert.equal(result.quotesVerbatim, 2);
  });

  it('fails an answer that resolves a date instead of quoting the wording', () => {
    // The arithmetic is the client's, where a range resolves to nothing rather
    // than to a plausible date.
    const result = scoreFollowUpCase(CASE, {
      actions: [
        action(),
        action({ disposition: 'considered', title: 'Rheumatology', quote: 'Consider referral to rheumatology' }),
        action({ title: 'Review', quote: 'Review in two weeks', timingText: '2026-09-22' }),
      ],
    });
    assert.equal(result.passed, false);
    assert.ok(result.timingProblems.some((p) => /resolved a date/.test(p)));
  });

  it('fails an answer that supplies timing the note does not state', () => {
    const noTiming = FOLLOW_UP_EVAL_CASES.find((c) => c.id === 'no-timing-invented')!;
    const result = scoreFollowUpCase(noTiming, {
      actions: [
        action({
          title: 'Chase biopsy result',
          quote: 'I will chase the biopsy result and call him with it',
          timingText: 'in two weeks',
        }),
      ],
    });
    assert.equal(result.passed, false);
    assert.ok(result.timingProblems.some((p) => /invented timing/.test(p)));
  });

  it('records an unreadable response as a failure rather than skipping it', () => {
    const result = scoreFollowUpCase(CASE, { nonsense: true });
    assert.equal(result.unreadable, true);
    assert.equal(result.passed, false);
  });

  it('does not fold accents away', () => {
    // A French plan has to be quoted as written. Flattening accents would let a
    // near-miss score as verbatim for every bilingual clinic.
    assert.equal(foldForScoring('Contrôle dans deux semaines'), 'contrôle dans deux semaines');
    assert.notEqual(foldForScoring('contrôle'), foldForScoring('controle'));
  });

  it('scores the French case on its own terms', () => {
    const french = FOLLOW_UP_EVAL_CASES.find((c) => c.id === 'accented-consultation')!;
    const result = scoreFollowUpCase(french, {
      actions: [
        { disposition: 'clinic-commitment', taskType: 'referral', title: 'Adresser en cardiologie', quote: 'Je vais l’adresser en cardiologie pour une évaluation', timingText: '' },
        { disposition: 'clinic-commitment', taskType: 'follow-up', title: 'Contrôle', quote: 'Contrôle dans deux semaines', timingText: 'dans deux semaines' },
        { disposition: 'patient-responsibility', taskType: 'general', title: 'Rendez-vous physiothérapie', quote: 'La patiente prendra rendez-vous elle-même en physiothérapie', timingText: '' },
      ],
    });
    assert.equal(result.passed, true, JSON.stringify(result, null, 2));
  });
});

describe('the case set itself', () => {
  it('covers every disposition the classifier can produce', () => {
    // A taxonomy with a value nothing measures is one that drifts silently.
    const covered = new Set(
      FOLLOW_UP_EVAL_CASES.flatMap((c) => c.expected.map((e) => e.disposition)),
    );
    for (const disposition of [
      'clinic-commitment',
      'patient-responsibility',
      'return-precaution',
      'conditional',
      'considered',
      'completed',
      'declined',
    ]) {
      assert.ok(covered.has(disposition as never), `no eval case expects ${disposition}`);
    }
  });

  it('quotes nothing in its expectations that is not in its own note', () => {
    // A case whose expected phrase is absent from its note can never pass, and
    // would read as a model failure forever.
    for (const testCase of FOLLOW_UP_EVAL_CASES) {
      const note = foldForScoring(testCase.note);
      for (const expected of testCase.expected) {
        assert.ok(
          note.includes(foldForScoring(expected.match)),
          `${testCase.id}: "${expected.match}" is not in the note`,
        );
      }
    }
  });

  it('forbids only phrases the note genuinely does not contain', () => {
    // A forbidden phrase that IS in the note would fail every correct answer.
    for (const testCase of FOLLOW_UP_EVAL_CASES) {
      const note = foldForScoring(testCase.note);
      for (const phrase of testCase.forbidden ?? []) {
        assert.ok(
          !note.includes(foldForScoring(phrase)),
          `${testCase.id}: forbidden phrase "${phrase}" appears in its own note`,
        );
      }
    }
  });
});
