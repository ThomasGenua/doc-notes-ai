// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { InstructionRow } from '@/lib/bilingualInstructions';
import type { HandoutDraft } from '@/hooks/useInstructionDraft';

const mocks = vi.hoisted(() => ({ demo: false, user: { id: 'doctor' }, post: vi.fn(), toast: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/hooks/useDemoMode', () => ({ useDemoMode: () => ({ isDemoMode: mocks.demo }), DEMO_USER: { id: 'fictional' } }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/lib/api/client', () => ({ apiPost: mocks.post }));
vi.mock('./ScribeConsent', () => ({ ScribeConsent: ({ onConsented }: { onConsented: (value: boolean) => void }) => <button onClick={() => onConsented(true)}>Grant test consent</button> }));
import { TranslatedInstructionsButton } from './TranslatedInstructionsButton';

const fixture: InstructionRow = { id: 'row-1', title: 'Test', source_text: 'Use 5 mg.', translated_text: 'Use 5 mg.', language: 'es', status: 'translated', error: null, released_to_patient: false, updated_at: 'version-1', content_hash: 'hash-1', reviewed_at: null, job_status: 'completed' };
let rows: InstructionRow[];
let rejectReview = false;
let rejectEnqueue = false;
let rejectList = false;
let draft: HandoutDraft | null;
beforeEach(() => {
  mocks.demo = false;
  rows = [{ ...fixture }]; rejectReview = false; rejectEnqueue = false; rejectList = false;
  draft = null;
  mocks.toast.mockClear(); mocks.post.mockReset();
  mocks.post.mockImplementation(async (path: string, body: Record<string, unknown>) => {
    if (path === '/instructions/draft-load') return { data: draft, error: null };
    if (path === '/instructions/draft-save') {
      draft = { id: 'draft-1', source_text: String(body.sourceText), language: String(body.targetLanguage), state: 'active', version: Number(body.expectedVersion) + 1,
        request_key: draft?.source_text === body.sourceText && draft?.language === body.targetLanguage ? draft.request_key : crypto.randomUUID() };
      return { data: draft, error: null };
    }
    if (path === '/instructions/list') return rejectList ? { data: null, error: { message: 'Network interrupted' } } : { data: rows, error: null };
    if (path === '/instructions/review' && rejectReview) return { data: null, error: { message: 'Instructions changed' } };
    if (path === '/instructions/enqueue' && rejectEnqueue) return { data: null, error: { message: 'Network interrupted' } };
    return { data: { ok: true, id: 'row-1' }, error: null };
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
it('opens from the visit guide through controlled state without queuing or releasing instructions', async () => {
  const changed=vi.fn();
  render(<TranslatedInstructionsButton patientId="patient-a" noteId="note-a" patientName="Synthetic" open onOpenChange={changed}/>);
  await screen.findAllByText('Draft translation', { exact: false });
  expect(mocks.post).toHaveBeenCalledWith('/instructions/list',expect.objectContaining({patientId:'patient-a',noteId:'note-a'}));
  expect(mocks.post.mock.calls.some(([path])=>['/instructions/enqueue','/instructions/review','/instructions/release'].includes(path))).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:'Close'}));
  await waitFor(()=>expect(changed).toHaveBeenCalledWith(false));
});
it('never calls a live instruction endpoint in demo mode', async () => {
  mocks.demo = true;
  render(<TranslatedInstructionsButton patientId="fictional-patient" patientName="Fictional" />);
  fireEvent.click(screen.getByRole('button', { name: 'Bilingual instructions' }));
  await screen.findByText('Demo only. Translation and release are disabled.');
  expect(mocks.post).not.toHaveBeenCalled();
});
const open = async () => { fireEvent.click(screen.getByRole('button', { name: 'Bilingual instructions' })); await screen.findAllByText('Draft translation', { exact: false }); };

it('records explicit review before releasing the exact content hash', async () => {
  render(<TranslatedInstructionsButton patientId="patient-a" patientName="Fictional A" />);
  await open();
  expect((screen.getByRole('button', { name: 'Mark handout released' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Mark handout released' }));
  await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/instructions/release', { id: fixture.id, contentHash: 'hash-1' }));
  expect(mocks.post).toHaveBeenCalledWith('/instructions/review', { id: fixture.id, contentHash: 'hash-1', attested: true });
  const paths = mocks.post.mock.calls.map(call => call[0]);
  expect(paths.indexOf('/instructions/review')).toBeLessThan(paths.indexOf('/instructions/release'));
});

it('never releases after a server rejection of a stale review', async () => {
  rejectReview = true;
  render(<TranslatedInstructionsButton patientId="patient-a" patientName="Fictional A" />); await open();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Mark handout released' }));
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Action not confirmed' })));
  expect(mocks.post.mock.calls.some(call => call[0] === '/instructions/release')).toBe(false);
});

it('retries an existing row only after consent and blocks retry while already queued', async () => {
  rows = [{ ...fixture, translated_text: null, status: 'pending_translation', job_status: 'failed' }];
  const { unmount } = render(<TranslatedInstructionsButton patientId="patient-a" patientName="Fictional A" />); await open();
  expect((screen.getByRole('button', { name: 'Retry translation' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Grant test consent' }));
  fireEvent.click(screen.getByRole('button', { name: 'Retry translation' }));
  await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/instructions/retry', { id: fixture.id, contentHash: 'hash-1', aiConsent: true }));
  unmount();
  rows = [{ ...rows[0], job_status: 'queued' } as InstructionRow];
  render(<TranslatedInstructionsButton patientId="patient-a" patientName="Fictional A" />); await open();
  fireEvent.click(screen.getByRole('button', { name: 'Grant test consent' }));
  expect((screen.getByRole('button', { name: 'Retry translation' }) as HTMLButtonElement).disabled).toBe(true);
});

it('reuses a submission key after a lost response and changes it when original text changes', async () => {
  rejectEnqueue = true;
  render(<TranslatedInstructionsButton patientId="patient-a" patientName="Fictional A" />); await open();
  fireEvent.click(screen.getByRole('button', { name: 'Grant test consent' }));
  const original = screen.getByLabelText('Original instructions');
  fireEvent.change(original, { target: { value: 'Synthetic new instructions' } });
  const submit = screen.getByRole('button', { name: 'Translate instructions' });
  fireEvent.click(submit);
  await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
  await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(submit);
  await waitFor(() => expect(mocks.post.mock.calls.filter(call => call[0] === '/instructions/enqueue')).toHaveLength(2));
  await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));
  fireEvent.change(original, { target: { value: 'Changed original' } }); fireEvent.click(submit);
  await waitFor(() => expect(mocks.post.mock.calls.filter(call => call[0] === '/instructions/enqueue')).toHaveLength(3));
  const calls = mocks.post.mock.calls.filter(call => call[0] === '/instructions/enqueue');
  expect(calls[0][1].idempotencyKey).toBe(calls[1][1].idempotencyKey);
  expect(calls[2][1].idempotencyKey).not.toBe(calls[0][1].idempotencyKey);
});

it('resets chart-local review and consent when the patient changes', async () => {
  const { rerender } = render(<TranslatedInstructionsButton patientId="patient-a" patientName="Fictional A" />); await open();
  fireEvent.click(screen.getByRole('checkbox'));
  rerender(<TranslatedInstructionsButton patientId="patient-b" patientName="Fictional B" />);
  expect(screen.queryByRole('checkbox')).toBeNull();
});

it('keeps queued rows and unchanged review through a polling failure, but invalidates changed text', async () => {
  let poll: () => void = () => undefined;
  vi.spyOn(globalThis, 'setInterval').mockImplementation(handler => {
    if (typeof handler === 'function') poll = () => handler();
    return 0 as unknown as ReturnType<typeof setInterval>;
  });
  rows.push({ ...fixture, id: 'queued', translated_text: null, status: 'pending_translation', job_status: 'queued' });
  render(<TranslatedInstructionsButton patientId="patient-a" patientName="Fictional A" />); await open();
  fireEvent.click(screen.getByRole('checkbox'));
  rejectList = true;
  await act(async () => { poll(); });
  expect(screen.getByText('Translation queued')).toBeTruthy();
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
  rejectList = false;
  await act(async () => { poll(); });
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
  rows[0] = { ...fixture, translated_text: 'Changed version', content_hash: 'hash-2', updated_at: 'version-2' };
  await act(async () => { poll(); });
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
});
