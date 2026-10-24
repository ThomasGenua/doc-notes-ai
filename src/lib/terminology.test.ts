import { expect, it } from 'vitest';
import { previewTerminology, type TerminologyEntry } from './terminology';
const entry: TerminologyEntry = { id: 'one', term: 'acetominophen', preferred: 'acetaminophen', language: 'en', enabled: true, version: 1 };
it('previews complete terms without changing source or another language', () => {
  const source = 'acetominophen and xacetominophen';
  expect(previewTerminology(source, [entry], 'en')).toBe('acetaminophen and xacetominophen');
  expect(source).toBe('acetominophen and xacetominophen');
  expect(previewTerminology(source, [entry], 'fr')).toBe(source);
  expect(previewTerminology(source, [{ ...entry, enabled: false }], 'en')).toBe(source);
});
it('treats punctuation as literal text and replacement dollar signs as text', () => {
  expect(previewTerminology('A+B AAB', [{ ...entry, term: 'A+B', preferred: '$&', language: '*' }], 'fr')).toBe('$& AAB');
});
