// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NotesListView } from './NotesListView';
import { openNoteSelection } from '@/lib/openNote';
import { unsavedWork } from '@/lib/unsavedWork';
import type { PatientNote } from '@/types/medical';
const note = { id: 'note-one', patientName: 'Synthetic Patient', chiefComplaint: 'Review', notes: 'Draft',
  status: 'draft', createdAt: new Date('2026-11-01'), updatedAt: new Date('2026-11-01') } as PatientNote;
function Harness() {
  const [selected, setSelected] = useState<PatientNote | null>(null);
  const [view, setView] = useState('notes');
  return view === 'notes' ? <form onSubmit={event => { event.preventDefault(); throw new Error('Unexpected form submit'); }}>
    <NotesListView notes={[note]} onSelectNote={value => void openNoteSelection(() => { setSelected(value); setView('detail'); })} />
  </form> : <h1>{selected?.id}</h1>;
}
afterEach(() => { cleanup(); unsavedWork.abandon(); });
describe('opening a note', () => {
  it('opens the selected note on one click without submitting a containing form', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /Synthetic Patient.*Review.*Open/ }));
    expect(screen.getByRole('heading').textContent).toBe('note-one');
  });
  it('completes the original click after unsaved work is discarded', async () => {
    let dirty = true;
    const unregister = unsavedWork.register({ dirty: () => dirty, save: async () => false, discard: async () => { dirty = false; } });
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /Synthetic Patient.*Review.*Open/ }));
    expect(screen.queryByText('note-one')).toBeNull();
    await act(() => unsavedWork.decide('discard'));
    expect(screen.getByRole('heading').textContent).toBe('note-one');
    unregister();
  });
  it('leaves the list unchanged when navigation is cancelled', async () => {
    const unregister = unsavedWork.register({ dirty: () => true, save: async () => false, discard: async () => {} });
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /Synthetic Patient.*Review.*Open/ }));
    await act(() => unsavedWork.decide('stay'));
    expect(screen.getByRole('button', { name: /Synthetic Patient.*Review.*Open/ })).toBeTruthy();
    unregister();
  });
});
