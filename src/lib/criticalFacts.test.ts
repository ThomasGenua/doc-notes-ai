import { describe, expect, it } from 'vitest';
import { normalizeFacts, checkFacts, proposeAddToSection, type CriticalFact } from './criticalFacts';

const fact = (o: Partial<CriticalFact> = {}): CriticalFact => ({
  category: 'symptom',
  summary: 'Cough for three days.',
  quote: 'coughing for about three days',
  placement: 'in-note',
  noteText: '',
  ...o,
});

describe('normalizeFacts', () => {
  it('accepts the documented shape', () => {
    const out = normalizeFacts({
      facts: [{ category: 'allergy', summary: 'Penicillin allergy.', quote: 'penicillin gives me hives', placement: 'absent', noteText: '' }],
    });
    expect(out).toHaveLength(1);
    expect(out[0].category).toBe('allergy');
  });

  it('drops a fact with no quote, because nothing can verify it', () => {
    // An unverifiable assertion that an allergy was discussed is the single
    // most damaging thing this could produce.
    expect(normalizeFacts({ facts: [{ category: 'allergy', summary: 'Allergy.', placement: 'absent' }] })).toEqual([]);
  });

  it('falls back rather than dropping a fact with an unknown category', () => {
    const out = normalizeFacts({ facts: [{ category: 'invented', summary: 's', quote: 'q', placement: 'absent' }] });
    expect(out[0].category).toBe('symptom');
  });

  it('treats an unknown placement as absent, never as in-note', () => {
    // Defaulting to "in-note" would hide a fact by assuming the best case.
    const out = normalizeFacts({ facts: [{ category: 'allergy', summary: 's', quote: 'q', placement: 'nonsense' }] });
    expect(out[0].placement).toBe('absent');
  });

  it('survives the shapes a model returns when it goes wrong', () => {
    expect(normalizeFacts(null)).toEqual([]);
    expect(normalizeFacts('nope')).toEqual([]);
    expect(normalizeFacts({ facts: [null, 3, 'x'] })).toEqual([]);
  });

  it('caps a runaway response', () => {
    const many = Array.from({ length: 90 }, (_, i) => ({ category: 'symptom', summary: `s${i}`, quote: `q${i}`, placement: 'absent' }));
    expect(normalizeFacts({ facts: many }).length).toBeLessThanOrEqual(40);
  });

  it('puts contradictions first, then what is missing, then allergies before symptoms', () => {
    // A clinician reads the top of this list and may not read the bottom, so
    // the order is a clinical judgement rather than a cosmetic one.
    const out = normalizeFacts({
      facts: [
        { category: 'symptom', summary: 'in note', quote: 'a', placement: 'in-note' },
        { category: 'symptom', summary: 'missing symptom', quote: 'b', placement: 'absent' },
        { category: 'allergy', summary: 'missing allergy', quote: 'c', placement: 'absent' },
        { category: 'medication', summary: 'wrong dose', quote: 'd', placement: 'contradicted' },
      ],
    });
    expect(out.map((f) => f.summary)).toEqual([
      'wrong dose',
      'missing allergy',
      'missing symptom',
      'in note',
    ]);
  });
});

describe('checkFacts', () => {
  const transcript = 'Patient says penicillin gives me hives, and has been coughing for about three days.';

  it('keeps a fact whose quote is really in the transcript', () => {
    expect(checkFacts([fact()], transcript)).toHaveLength(1);
  });

  it('drops a fact whose quote was invented', () => {
    expect(checkFacts([fact({ quote: 'allergic to sulfa drugs' })], transcript)).toEqual([]);
  });

  it('tolerates reflowed whitespace and case', () => {
    expect(checkFacts([fact({ quote: 'Coughing   for\nabout THREE days' })], transcript)).toHaveLength(1);
  });
});

/**
 * The safety property. "Add to section" must never be able to change a note by
 * itself — it returns the edit it WOULD make, and the caller applies it only
 * after the clinician has seen both texts.
 */
describe('proposeAddToSection', () => {
  const note = ['Subjective:', 'Cough for three days.', '', 'Plan:', 'Review in six weeks.', ''].join('\n');

  it('does not modify the note it was given', () => {
    const before = note;
    proposeAddToSection(note, 'Plan:', 'Advised to return if fever.');
    expect(note).toBe(before);
  });

  it('returns both texts so the clinician can see the difference', () => {
    const edit = proposeAddToSection(note, 'Plan:', 'Advised to return if fever.');
    expect(edit?.before).toBe(note);
    expect(edit?.after).toContain('Advised to return if fever.');
  });

  it('adds to the end of the section, not above what is already there', () => {
    const edit = proposeAddToSection(note, 'Subjective:', 'Also reports fatigue.');
    const lines = edit!.after.split('\n');
    expect(lines.indexOf('Cough for three days.')).toBeLessThan(lines.indexOf('Also reports fatigue.'));
    // And it stays inside its own section.
    expect(lines.indexOf('Also reports fatigue.')).toBeLessThan(lines.indexOf('Plan:'));
  });

  it('leaves every other section byte-for-byte identical', () => {
    const edit = proposeAddToSection(note, 'Plan:', 'Advised to return if fever.');
    expect(edit!.after.split('Plan:')[0]).toBe(note.split('Plan:')[0]);
  });

  it('refuses a heading the note does not have, rather than inventing it', () => {
    // Appending a heading the template never asked for would silently change
    // the note's shape.
    expect(proposeAddToSection(note, 'Objective:', 'BP 120/80.')).toBeNull();
  });
});
