// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
vi.mock('@/hooks/useUiTranslation', () => ({ useUiTranslation: () => (s: string) => s }));
import { NotesListView } from './NotesListView';
afterEach(cleanup);
it('opens the selected note on the first click without submitting a surrounding form', () => {
  const note = { id: 'note-1', patientName: 'Test Patient', chiefComplaint: 'Cough', notes: 'Saved text', createdAt: new Date(), updatedAt: new Date() };
  const open = vi.fn();
  const submit = vi.fn((event) => event.preventDefault());
  render(<form onSubmit={submit}><NotesListView notes={[note]} onSelectNote={open} /></form>);
  fireEvent.click(screen.getByRole('button', { name: /Test Patient/ }));
  expect(open).toHaveBeenCalledExactlyOnceWith(note);
  expect(submit).not.toHaveBeenCalled();
});
