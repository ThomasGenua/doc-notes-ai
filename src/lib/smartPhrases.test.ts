import { describe, expect, it } from 'vitest';
import {
  expandAtCaret,
  mergePhrases,
  nextBlank,
  normalizeTrigger,
  STARTER_PHRASES,
  phraseProblem,
  unfilledBlanks,
  type SmartPhrase,
} from './smartPhrases';

const phrases: SmartPhrase[] = [
  { trigger: '.htn', expansion: 'BP: ***' },
  { trigger: '.ok', expansion: 'Well.' },
];

describe('smart phrase expansion', () => {
  it('keeps a clinician-authored override when a built-in field list changes', () => {
    const own = {trigger:'.normalpe',expansion:'My own examination prompts: ***'};
    expect(mergePhrases([own]).find(p=>p.trigger===own.trigger)).toMatchObject({...own,builtIn:false});
  });

  it.each(STARTER_PHRASES)('$trigger only inserts unanswered fields, never chart findings or a plan', phrase => {
    const lines = phrase.expansion.split('\n');
    for (const line of lines) expect(line).toMatch(/^[^:*\n]+: \*\*\*$/);
    const inserted = expandAtCaret(phrase.trigger, phrase.trigger.length, STARTER_PHRASES)!;
    expect(unfilledBlanks(inserted.text)).toBe(lines.length);
    expect(inserted.text.slice(inserted.selectionStart, inserted.selectionEnd)).toBe('***');
  });

  it('replaces a shortcut typed at the caret and selects the first blank', () => {
    const r = expandAtCaret('Seen today. .htn', 16, phrases, ' ');
    expect(r?.text).toBe('Seen today. BP: *** ');
    expect(r?.text.slice(r.selectionStart, r.selectionEnd)).toBe('***');
  });

  it('puts the caret after the text when the phrase has no blank', () => {
    const r = expandAtCaret('.ok', 3, phrases, ' ');
    expect(r).toEqual({ text: 'Well. ', selectionStart: 6, selectionEnd: 6 });
  });

  it('matches regardless of case', () => {
    expect(expandAtCaret('.HTN', 4, phrases)?.text).toBe('BP: ***');
  });

  it('does not expand inside a word or a number', () => {
    expect(expandAtCaret('e.g.htn', 7, phrases)).toBeNull();
    expect(expandAtCaret('dose 1.5', 8, phrases)).toBeNull();
  });

  it('does not expand an unknown shortcut', () => {
    expect(expandAtCaret('.nothing', 8, phrases)).toBeNull();
  });
});

describe('blanks', () => {
  it('counts free-standing *** as unfilled blanks', () => {
    expect(unfilledBlanks('BP: *** HR: ***\nPlan: ***')).toBe(3);
    expect(unfilledBlanks('A1c: *** (date ***)')).toBe(2);
  });

  it('does not count markdown emphasis as a blank', () => {
    expect(unfilledBlanks('***Allergy: penicillin***')).toBe(0);
    expect(unfilledBlanks('')).toBe(0);
  });

  it('finds the next blank and wraps to the top', () => {
    const text = 'a *** b *** c';
    expect(nextBlank(text, 3)).toEqual({ start: 8, end: 11 });
    expect(nextBlank(text, 12)).toEqual({ start: 2, end: 5 });
    expect(nextBlank('none', 0)).toBeNull();
  });
});

describe('saving phrases', () => {
  it('normalises the shortcut to lower case with a leading dot', () => {
    expect(normalizeTrigger(' HTN ')).toBe('.htn');
  });

  it('rejects shortcuts with spaces or that are too long', () => {
    expect(phraseProblem('.my phrase', 'x')).not.toBeNull();
    expect(phraseProblem('.' + 'a'.repeat(25), 'x')).not.toBeNull();
    expect(phraseProblem('.copd2', 'COPD follow-up')).toBeNull();
  });

  it('rejects an empty expansion', () => {
    expect(phraseProblem('.x', '   ')).not.toBeNull();
  });

  it("lets a doctor's own phrase replace a starter with the same shortcut", () => {
    const merged = mergePhrases([{ trigger: '.ROS', expansion: 'Mine' }], [{ trigger: '.ros', expansion: 'Starter' }]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ trigger: '.ros', expansion: 'Mine', builtIn: false });
  });
});
