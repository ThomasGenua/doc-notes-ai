import { expect, it } from 'vitest';
import { viewTitle } from './viewTitle';
it('names each clinical view instead of keeping the dashboard title', () => {
  expect(viewTitle('dashboard')).toBe('Today');
  expect(viewTitle('voice-notes')).toBe('Consultations');
  expect(viewTitle('notes')).toBe('Clinical Notes');
  expect(viewTitle('note-detail')).toBe('Clinical Note');
  expect(viewTitle('drug-interactions')).toBe('Drug Checker');
  expect(viewTitle('reports')).toBe('Reports');
});
