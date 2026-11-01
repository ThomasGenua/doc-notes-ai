import { expect, it } from 'vitest';
import { viewTitle } from './viewTitle';
it.each([
  ['dashboard', 'Today'], ['notes', 'Clinical Notes'], ['voice-notes', 'Consultations'],
  ['daily-schedule', 'Schedule'], ['research', 'Research'], ['drug-interactions', 'Drug Checker'],
  ['patient-detail', 'Patient Detail'],
] as const)('names %s without retaining the dashboard title', (view, title) => {
  expect(viewTitle(view)).toBe(title + ' — GPTDoc');
});
it('distinguishes new-note creation', () => expect(viewTitle('note-detail', true)).toBe('New Clinical Note — GPTDoc'));
