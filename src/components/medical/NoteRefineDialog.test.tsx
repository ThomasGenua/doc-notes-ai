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
  render(<NoteRefineDialog aiConsented open onOpenChange={vi.fn()} note={note} sections={sections} lockedSections={['History']} onApply={apply} />);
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
  const view = render(<NoteRefineDialog aiConsented {...props} />);
  fireEvent.change(screen.getByPlaceholderText('Describe the revision you want.'), { target: { value: 'Shorten plan' } });
  fireEvent.click(screen.getByRole('button', { name: 'Revise' }));
  await waitFor(() => expect(invoke).toHaveBeenCalled());
  view.rerender(<NoteRefineDialog aiConsented {...props} note={`${note} New edit.`} />);
  await act(async () => { resolve({ data: { content: note }, error: null }); });
  await screen.findByText('The note or source changed. Request a new revision.');
  expect(apply).not.toHaveBeenCalled(); expect(screen.queryByRole('button', { name: 'Apply revision' })).toBeNull();
});
it('lets the clinician reject an individual edit', async () => {
  invoke.mockResolvedValue({ data: { content: 'History:\nNew history.\nPlan:\nNew plan.' }, error: null });
  const apply = vi.fn();
  render(<NoteRefineDialog aiConsented open onOpenChange={vi.fn()} note={note} sections={sections} onApply={apply} />);
  fireEvent.change(screen.getByPlaceholderText('Describe the revision you want.'), { target: { value: 'Tighten wording' } });
  fireEvent.click(screen.getByRole('button', { name: 'Revise' }));
  await screen.findByRole('button', { name: 'Apply revision' });
  fireEvent.click(screen.getAllByRole('checkbox')[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Apply revision' }));
  expect(apply).toHaveBeenCalledWith('History:\nReviewed history.\nPlan:\nNew plan.');
});
it('does not send the note to the AI service without consent for this visit, and says why', async () => {
  const apply = vi.fn();
  render(<NoteRefineDialog aiConsented={false} open onOpenChange={vi.fn()} note={note} sections={sections} onApply={apply} />);
  fireEvent.change(screen.getByPlaceholderText('Describe the revision you want.'), { target: { value: 'Shorten plan' } });
  expect((screen.getByRole('button', { name: 'Revise' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText(/Record the patient's consent before sending a transcript/i)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Revise' }));
  expect(invoke).not.toHaveBeenCalled();
});
it('sends the consent it was given', async () => {
  invoke.mockResolvedValue({ data: { content: note }, error: null });
  render(<NoteRefineDialog aiConsented open onOpenChange={vi.fn()} note={note} sections={sections} onApply={vi.fn()} />);
  fireEvent.change(screen.getByPlaceholderText('Describe the revision you want.'), { target: { value: 'Shorten plan' } });
  fireEvent.click(screen.getByRole('button', { name: 'Revise' }));
  await waitFor(() => expect(invoke).toHaveBeenCalled());
  expect(invoke.mock.calls[0]![1].body.aiConsent).toBe(true);
});
it('carries the selected patient report into a revision without altering the transcript', async () => {
  invoke.mockResolvedValue({ data: { content: note }, error: null });
  const selection = { id: 'intake-1', appointmentId: 'visit-1', hash: 'hash', fields: ['concerns' as const] };
  render(<NoteRefineDialog aiConsented open onOpenChange={vi.fn()} note={note} transcript="Original recording" patientId="patient-a" appointmentId="visit-1" intakeSelection={selection} sections={sections} onApply={vi.fn()} />);
  fireEvent.change(screen.getByPlaceholderText('Describe the revision you want.'), { target: { value: 'Shorten plan' } });
  fireEvent.click(screen.getByRole('button', { name: 'Revise' }));
  await waitFor(() => expect(invoke).toHaveBeenCalled());
  expect(invoke.mock.calls[0]![1].body).toMatchObject({ transcript: 'Original recording', patientId: 'patient-a', appointmentId: 'visit-1', intakeSelection: selection });
});
it('sends only the saved note identity for the server to resolve its immutable intake', async () => {
  invoke.mockResolvedValue({ data: { content: note }, error: null });
  render(<NoteRefineDialog aiConsented open onOpenChange={vi.fn()} note={note} patientId="patient-a" intakeNoteId="note-1" sections={sections} onApply={vi.fn()} />);
  fireEvent.change(screen.getByPlaceholderText('Describe the revision you want.'), { target: { value: 'Shorten plan' } });
  fireEvent.click(screen.getByRole('button', { name: 'Revise' }));
  await waitFor(() => expect(invoke).toHaveBeenCalled());
  expect(invoke.mock.calls[0]![1].body.intakeNoteId).toBe('note-1');
});
it('warns when a revision drops a documented dose or adds an unverified number', async () => {
  invoke.mockResolvedValue({ data: { content: 'History:\nReviewed history.\nPlan:\nStart ramipril 10 mg daily.' }, error: null });
  render(
    <NoteRefineDialog
      aiConsented
      open
      onOpenChange={vi.fn()}
      note="History:\nReviewed history.\nPlan:\nContinue ramipril 5 mg daily."
      transcript="Keep ramipril 5 mg daily."
      sections={sections}
      onApply={vi.fn()}
    />,
  );
  fireEvent.change(screen.getByPlaceholderText('Describe the revision you want.'), { target: { value: 'Tighten plan' } });
  fireEvent.click(screen.getByRole('button', { name: 'Revise' }));
  await screen.findByText('Numeric dose or measurement check:');
  expect(screen.getByText('5 mg')).toBeTruthy();
  expect(screen.getByText('10 mg')).toBeTruthy();
});

it('requires acknowledgement of the selected unit change before application', async()=>{
  const original = 'Plan:\nTest drug 10 mg.';
  const revised = 'Plan:\nTest drug 10 mcg.';
  invoke.mockResolvedValue({data:{content:revised},error:null});
  const apply = vi.fn();
  render(<NoteRefineDialog aiConsented open onOpenChange={vi.fn()} note={original} sections={sections} onApply={apply}/>);
  fireEvent.change(screen.getByPlaceholderText('Describe the revision you want.'),{target:{value:'Tighten wording'}});
  fireEvent.click(screen.getByRole('button',{name:'Revise'}));
  const action = await screen.findByRole('button',{name:'Apply revision'}) as HTMLButtonElement;
  expect(action.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox',{name:'I checked these changes against the source.'}));
  expect(action.disabled).toBe(false);
  fireEvent.click(action);
  expect(apply).toHaveBeenCalledWith(revised);
});

it('ties the schedule acknowledgement to the exact set of edits', async () => {
  const original = note.replace('Old plan.', 'Continue ramipril 5 mg daily.');
  const proposed = original.replace('daily', 'weekly').replace('Reviewed history.', 'History reviewed.');
  invoke.mockResolvedValue({ data: { content: proposed }, error: null });
  const apply = vi.fn();
  render(<NoteRefineDialog aiConsented open onOpenChange={vi.fn()} note={original} sections={sections} onApply={apply} />);
  fireEvent.change(screen.getByPlaceholderText('Describe the revision you want.'), { target: { value: 'Tighten wording' } });
  fireEvent.click(screen.getByRole('button', { name: 'Revise' }));
  const confirm = await screen.findByLabelText(/I checked these changes/);
  const accept = screen.getByRole('button', { name: 'Apply revision' });
  expect(screen.getByText('Dosing frequency')).toBeTruthy();
  expect(accept).toHaveProperty('disabled', true);
  fireEvent.click(confirm);
  expect(accept).toHaveProperty('disabled', false);
  fireEvent.click(screen.getAllByRole('checkbox').find(box => box !== confirm)!);
  expect(accept).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByLabelText(/I checked these changes/));
  fireEvent.click(accept);
  expect(apply).toHaveBeenCalledWith(original.replace('daily', 'weekly'));
});
