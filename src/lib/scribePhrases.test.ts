import { expect, it } from 'vitest';
import { expandPhrase, phraseFields, insertPhrase } from './scribePhrases';
it('expands explicit values only, including repeated placeholders', () => {
  expect(phraseFields('Review in {{interval}}. Confirm {{interval}}.')).toEqual(['interval']);
  expect(expandPhrase('Review in {{interval}}.', { interval: ' 2 weeks ' })).toBe('Review in 2 weeks.');
  expect(() => expandPhrase('Review in {{interval}}.', {})).toThrow();
});
it('does not invent or substitute patient facts', () => {
  expect(expandPhrase('Discussed {{topic}}', { topic: '$&' })).toBe('Discussed $&');
  expect(expandPhrase('Clinician-authored text', {})).toBe('Clinician-authored text');
});
it('replaces only a complete shortcut at the cursor', () => {
  expect(insertPhrase('.fu before .fu after', 14, '.fu', 'review').text).toBe('.fu before review after');
  expect(insertPhrase('x.fu', 4, '.fu', 'review').text).toBe('x.fureview');
  expect(insertPhrase('A B', 2, '.fu', 'review ').text).toBe('A review B');
  expect(() => insertPhrase('A', 4, '.fu', 'x')).toThrow();
});
