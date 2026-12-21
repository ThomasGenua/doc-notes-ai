// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DocumentationState } from '@/lib/documentationPreferences';
const call = vi.fn();
vi.mock('@/lib/documentationPreferences', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/documentationPreferences')>(),
  documentationPreferenceAction: (...args: unknown[]) => call(...args),
}));
import { DocumentationPreferencesPanel } from './DocumentationPreferencesPanel';
const original = 'No fever.\nPossible viral illness.\nReview tomorrow.';
const edited = original.split('\n').map(line => '- ' + line).join('\n');
const empty: DocumentationState = { preferences: [], observations: [], language: 'en' };
afterEach(() => { cleanup(); call.mockReset(); });
describe('explicit documentation preference review', () => {
  it('submits only rule IDs, requires repeated edits, and approves explicitly', async () => {
    call.mockResolvedValueOnce(empty).mockResolvedValueOnce({ ...empty, observations: [{ rule_id: 'bullets', count: 2 }] }).mockResolvedValueOnce({ ...empty, preferences: [{ id: 'pref', rule_id: 'bullets', enabled: true, previous_enabled: false, version: 1 }], observations: [{ rule_id: 'bullets', count: 2 }] });
    render(<DocumentationPreferencesPanel noteId="note-a" original={original} edited={edited} language="en" locked={false} />);
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Documentation preferences' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Check presentation edits' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole('button', { name: 'Approve for this structure' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Check presentation edits' }));
    await screen.findByRole('button', { name: 'Approve for this structure' });
    expect(call.mock.calls[1]).toEqual(['observe', { noteId: 'note-a', ruleIds: ['bullets'] }]);
    fireEvent.click(screen.getByRole('button', { name: 'Approve for this structure' }));
    await screen.findByRole('button', { name: 'Disable' });
    expect(call.mock.calls[2][1]).toMatchObject({ ruleId: 'bullets', expectedVersion: 0, enabled: true });
    expect(JSON.stringify(call.mock.calls)).not.toContain('No fever');
  });
  it('disables checking signed notes and ignores responses after switching notes', async () => {
    let resolve!: (value: DocumentationState) => void;
    call.mockReturnValueOnce(new Promise<DocumentationState>(r => { resolve = r; })).mockResolvedValue(empty);
    const view = render(<DocumentationPreferencesPanel noteId="note-a" original={original} edited={edited} language="en" locked />);
    fireEvent.click(screen.getByRole('button', { name: 'Documentation preferences' }));
    expect((screen.getByRole('button', { name: 'Check presentation edits' }) as HTMLButtonElement).disabled).toBe(true);
    view.rerender(<DocumentationPreferencesPanel noteId="note-b" original={original} edited={edited} language="en" locked />);
    await waitFor(() => expect(call).toHaveBeenCalledWith('list', { noteId: 'note-b' }));
    resolve({ ...empty, preferences: [{ id: 'wrong', rule_id: 'prose', enabled: true, previous_enabled: false, version: 1 }] });
    await waitFor(() => expect(screen.queryByText('Use continuous prose')).toBeNull());
  });
  it('reuses the operation identifier when an approval response is lost', async () => {
    const observed = { ...empty, observations: [{ rule_id: 'bullets' as const, count: 2 }] };
    call.mockResolvedValueOnce(observed).mockRejectedValueOnce(new Error('Network failure')).mockResolvedValueOnce(observed);
    render(<DocumentationPreferencesPanel noteId="note-a" original={original} edited={edited} language="en" locked={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Documentation preferences' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Approve for this structure' }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Approve for this structure' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(3));
    expect(call.mock.calls[1][1]).toEqual(call.mock.calls[2][1]);
  });
});

it('previews only approved layout operations and changes the draft on explicit application',async()=>{
  const onApply = vi.fn();
  call.mockResolvedValueOnce({...empty,preferences:[
    {id:'r',rule_id:'uppercase-headings',enabled:true,version:1,previous_enabled:null},
    {id:'q',rule_id:'space-sections',enabled:false,version:1,previous_enabled:true},
  ]});
  const draft = 'History:\nSynthetic visit.\nPlan:\nContinue 5 mg.';
  render(<DocumentationPreferencesPanel noteId="note-a" original={draft} edited={draft} language="en" locked={false} onApply={onApply}/>);
  fireEvent.click(screen.getByRole('button',{name:'Documentation preferences'}));
  fireEvent.click(await screen.findByText('Preview approved layout on this draft'));
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Apply layout to draft'}));
  expect(onApply).toHaveBeenCalledWith('HISTORY:\nSynthetic visit.\nPLAN:\nContinue 5 mg.');
  expect(call.mock.calls).toEqual([['list',{noteId:'note-a'}]]);
});
