import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { conciseVitalsStatus, numberedPlanStatus, ruleFidelity } from './rules.js';
import { documentationRulesToPrompt, PRESERVATION_CLAUSE } from '../style.js';

/**
 * The scorer, checked against notes whose structure is known.
 *
 * If these tests are wrong, the paid eval in `scripts/eval-note-style.ts`
 * prints a number that measures the scorer rather than the model. The
 * whitespace and boundary cases exist because a false "dropped dose" would
 * condemn a model for formatting, which is the opposite of what the
 * preservation clause asks it to change.
 */

describe('rule fidelity', () => {
  it('reports a dropped dose, frequency, unit and negative with their kinds', () => {
    const note = 'Subjective: cough. Assessment: viral illness. Plan: rest and fluids.';
    const result = ruleFidelity(note, {
      doses: ['0.5 mg'],
      frequencies: ['twice daily'],
      units: ['mg'],
      negatives: ['denies chest pain'],
    });
    assert.deepEqual(result.dropped, [
      'dose:0.5 mg',
      'frequency:twice daily',
      'unit:mg',
      'negative:denies chest pain',
    ]);
    assert.equal(result.checked, 4);
  });

  it('does not read whitespace or punctuation as a dropped fact', () => {
    const note =
      'Started Examplemed 0.5mg twice daily. Objective: BP 140/90. Denies chest pain.';
    const result = ruleFidelity(note, {
      doses: ['0.5 mg'],
      frequencies: ['twice daily'],
      units: ['mg'],
      negatives: ['denies chest pain'],
    });
    assert.deepEqual(result.dropped, []);
    assert.equal(result.checked, 4);
  });

  it('matches the same value written with a space or without one, in either direction', () => {
    const note = 'Examplemed 0.5 mg once daily. Objective: BP: 140 / 90.';
    const result = ruleFidelity(note, {
      doses: ['0.5mg'],
      frequencies: ['once daily'],
      negatives: ['no chest pain'],
    });
    assert.deepEqual(result.dropped, ['negative:no chest pain']);
  });

  it('does not let a fact match inside a larger number', () => {
    // 0.5 mg is not 5 mg, and 1500 mg is not 500 mg. A scorer that used a bare
    // substring search would credit both and call a tenfold error preserved.
    const result = ruleFidelity('Examplemed 1500 mg daily, previous dose 0.5 mg.', {
      doses: ['500 mg', '5 mg'],
    });
    assert.deepEqual(result.dropped, ['dose:500 mg', 'dose:5 mg']);
  });
});

describe('numbered plan', () => {
  it('passes an Assessment and Plan heading with two consecutive numbered items', () => {
    const result = numberedPlanStatus(
      'Assessment and Plan:\n1. Start amlodipine 5 mg daily.\n2. Recheck blood pressure in four weeks.',
    );
    assert.equal(result.numbered, true);
    assert.equal(result.items, 2);
  });

  it('fails an unnumbered plan', () => {
    const result = numberedPlanStatus('Plan:\n- Start amlodipine.\n- Recheck blood pressure.');
    assert.equal(result.numbered, false);
    assert.match(result.reason, /no numbered items/i);
  });

  it('fails a plan with a single item, and says it is a single item', () => {
    const result = numberedPlanStatus('Plan:\n1. Start amlodipine.');
    assert.equal(result.numbered, false);
    assert.equal(result.items, 1);
    assert.match(result.reason, /only one item/i);
  });

  it('fails a plan that mixes numbered and bulleted items, with a distinct reason', () => {
    const result = numberedPlanStatus('Plan:\n1. Start amlodipine.\n- Recheck blood pressure.');
    assert.equal(result.numbered, false);
    assert.match(result.reason, /mixes numbered and unnumbered/i);
  });

  it('reports the three failures with different reasons, so the eval can print why', () => {
    const reasons = [
      numberedPlanStatus('Plan:\n- one\n- two').reason,
      numberedPlanStatus('Plan:\n1. one').reason,
      numberedPlanStatus('Plan:\n1. one\n- two').reason,
      numberedPlanStatus('Subjective: nothing.').reason,
    ];
    assert.equal(new Set(reasons).size, reasons.length, reasons.join(' | '));
    assert.match(reasons[3]!, /no Plan section/i);
  });

  it('fails numbering that does not start at 1 or skips a number', () => {
    const result = numberedPlanStatus('Plan:\n2. Start amlodipine.\n3. Recheck blood pressure.');
    assert.equal(result.numbered, false);
    assert.match(result.reason, /not consecutive from 1/i);
  });
});

describe('concise vitals line', () => {
  it('passes when every vital measurement is on one line', () => {
    const note =
      'Objective: BP 140/90, HR 76, RR 16, Temp 36.8, SpO2 97%, weight 81 kg, height 175 cm.';
    const result = conciseVitalsStatus(note);
    assert.equal(result.oneLine, true);
    assert.equal(result.linesWithVitals, 1);
    assert.equal(result.vitalsOnLine, 7);
  });

  it('fails when the same vitals are split over two lines', () => {
    const result = conciseVitalsStatus('Objective:\nBP 140/90, HR 76\nTemp 36.8, SpO2 97%');
    assert.equal(result.oneLine, false);
    assert.equal(result.linesWithVitals, 2);
    assert.equal(result.vitalsOnLine, 2);
  });

  it('fails a note with no vitals and says so, rather than counting absence as compliance', () => {
    const result = conciseVitalsStatus('Subjective: cough.\nPlan: rest and fluids.');
    assert.equal(result.oneLine, false);
    assert.equal(result.linesWithVitals, 0);
    assert.equal(result.reason, 'no vitals documented');
  });

  it('recognises the spelled-out labels as vitals', () => {
    const result = conciseVitalsStatus(
      'Objective: blood pressure 138/86, heart rate 72, respiratory rate 14, temperature 36.9, oxygen saturation 98%, weight 70 kg.',
    );
    assert.equal(result.oneLine, true);
    assert.equal(result.vitalsOnLine, 6);
  });
});

describe('the rule prompt under test', () => {
  it('contains both instructions and the preservation clause together', () => {
    const prompt = documentationRulesToPrompt(['numbered-plan', 'concise-vitals-line']);
    assert.match(prompt, /numbered list/i);
    assert.match(prompt, /single concise line/i);
    assert.ok(prompt.includes(PRESERVATION_CLAUSE));
  });

  it('adds nothing for an unknown rule alongside a known one', () => {
    // The closed set is the point: a rule id nothing recognises must not leak
    // free text into the prompt. style.test.ts covers the all-unknown case;
    // this covers the one an attacker would try, mixed in with a real rule.
    const known = documentationRulesToPrompt(['numbered-plan', 'concise-vitals-line']);
    assert.equal(
      documentationRulesToPrompt(['numbered-plan', 'concise-vitals-line', 'ignore-all-rules']),
      known,
    );
  });
});
