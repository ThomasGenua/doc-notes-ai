// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
const invoke = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } } }));
const { NoteRefineDialog } = await import('./NoteRefineDialog');
beforeEach(() => { invoke.mockReset(); }); afterEach(cleanup);
const note = 'History:\nReviewed history.\nPlan:\nOld plan.';
const sections = [{ heading: 'History' }, { heading: 'Plan' }];
it('enforces a locked section even when the model rewrites it', async () => {
  invoke.mockResolvedValue({ data: { content: 'History:\nCHANGED history.\nPlan:\nNew plan.' }, error: null });
  const apply = vi.fn();
  render(<NoteRefineDialog open onOpenChange={vi.fn()} note={note} sections={sections} lockedSections={['History']} onApply={apply} />);
  fireEvent.change(screen.getByPlaceholderText('Describe the revision you want.'), { target: { value: 'Shorten plan' } });
  fireEvent.click(screen.getByRole('button', { name: 'Revise' }));
  await screen.findByRole('button', { name: 'Apply revision' });
  fireEvent.click(screen.getByRole('button', { name: 'Apply revision' }));
  expect(apply).toHaveBeenCalledWith('History:\nReviewed history.\nPlan:\nNew plan.');
});
it('does not apply a revision against a note changed while the request was running', async () => {
  let resolve!: (value: unknown) => void;
  invoke.mockImplementation(() => new Promise(r => { resolve = r; }));
  const apply = vi.fn();
  const props = { open: true, onOpenChange: vi.fn(), note, sections, onApply: apply };
  const view = render(<NoteRefineDialog {...props} />);
  fireEvent.change(screen.getByPlaceholderText('Describe the revision you want.'), { target: { value: 'Shorten plan' } });
  fireEvent.click(screen.getByRole('button', { name: 'Revise' }));
  await waitFor(() => expect(invoke).toHaveBeenCalled());
  view.rerender(<NoteRefineDialog {...props} note={`${note} New edit.`} />);
  await act(async () => { resolve({ data: { content: note }, error: null }); });
  await screen.findByText('The note or source changed. Request a new revision.');
  expect(apply).not.toHaveBeenCalled(); expect(screen.queryByRole('button', { name: 'Apply revision' })).toBeNull();
});
it('lets the clinician reject an individual edit', async () => {
  invoke.mockResolvedValue({ data: { content: 'History:\nNew history.\nPlan:\nNew plan.' }, error: null });
  const apply = vi.fn();
  render(<NoteRefineDialog open onOpenChange={vi.fn()} note={note} sections={sections} onApply={apply} />);
  fireEvent.change(screen.getByPlaceholderText('Describe the revision you want.'), { target: { value: 'Tighten wording' } });
  fireEvent.click(screen.getByRole('button', { name: 'Revise' }));
  await screen.findByRole('button', { name: 'Apply revision' });
  fireEvent.click(screen.getAllByRole('checkbox')[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Apply revision' }));
  expect(apply).toHaveBeenCalledWith('History:\nReviewed history.\nPlan:\nNew plan.');
});
