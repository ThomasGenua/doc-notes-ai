// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MedicationReconciliationView, type ReconciliationSource } from './MedicationReconciliationView';
import { translatorFor } from '@/lib/uiMessages';
import type { Language } from '@/lib/uiLanguage';

const state = vi.hoisted(() => ({ post: vi.fn(), list: vi.fn(), language: 'en' as Language, userId: 'doctor' as string | null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: state.userId ? { id: state.userId } : null }) }));
vi.mock('@/hooks/useUiTranslation', () => ({ useUiTranslation: () => translatorFor(state.language) }));
vi.mock('@/lib/api/client', () => ({ api: {}, apiPost: (...args: unknown[]) => state.post(...args) }));
vi.mock('@/lib/fetchAllRows', () => ({ fetchAllRows: () => state.list() }));
const source = (id = 'p1'): ReconciliationSource => ({ patient: { id, firstName: id === 'p1' ? 'Synthetic' : 'Other', lastName: 'Patient' },
  medications: ['Original 5 mg daily'], prescriptions: [{ id: 'rx', medication_name: 'Synthetic', dosage: '10 mg', frequency: 'daily', instructions: 'with food' }], version: 'version' });
const ok = (data: unknown) => ({ data, error: null });
const failed = (status = 503) => ({ data: null, error: { status, message: 'Synthetic failure' } });
const open = async () => { render(<MedicationReconciliationView />); fireEvent.click(await screen.findByRole('button', { name: 'Synthetic Patient' })); await screen.findByLabelText('Medication entry 1'); };
const review = () => fireEvent.click(screen.getByRole('checkbox'));
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save reviewed medication list' }));
beforeEach(() => {
  state.language = 'en'; state.userId = 'doctor'; state.post.mockReset(); state.list.mockReset();
  state.list.mockResolvedValue({ data: [{ id: 'p1', first_name: 'Synthetic', last_name: 'Patient' }, { id: 'p2', first_name: 'Other', last_name: 'Patient' }], error: null });
  state.post.mockImplementation((path: string, body: { patientId: string }) => Promise.resolve(ok(path.endsWith('/read') ? source(body.patientId) : { id: 'receipt' })));
});
afterEach(cleanup);

it('keeps dose, frequency and instructions, with explicit review reset after every edit', async () => {
  await open(); expect((screen.getByRole('button', { name: 'Save reviewed medication list' }) as HTMLButtonElement).disabled).toBe(true);
  review(); fireEvent.click(screen.getByRole('button', { name: 'Add these details to the reviewed list' }));
  expect((screen.getByLabelText('Medication entry 2') as HTMLInputElement).value).toBe('Synthetic — 10 mg — daily — with food');
  expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe('false');
  review(); save();
  await screen.findByText('Medication list and review history saved together.');
  expect(state.post).toHaveBeenCalledWith('/clinical/medication-reconciliation/save', expect.objectContaining({ medications: ['Original 5 mg daily', 'Synthetic — 10 mg — daily — with food'], reviewed: true }));
});
it('never reports success on failed saves and retries the identical request id after a lost response', async () => {
  let attempts = 0;
  state.post.mockImplementation((path: string) => Promise.resolve(path.endsWith('/read') ? ok(source()) : ++attempts === 1 ? failed() : ok({ id: 'receipt' })));
  await open(); review(); save();
  expect((await screen.findByRole('alert')).textContent).toContain('Save could not be confirmed');
  expect(screen.queryByText('Medication list and review history saved together.')).toBeNull(); save();
  await screen.findByText('Medication list and review history saved together.');
  const writes = state.post.mock.calls.filter(([path]) => path.endsWith('/save'));
  expect(writes).toHaveLength(2); expect(writes[0][1].requestId).toBe(writes[1][1].requestId);
});
it('blocks stale saves and requires a fresh review after reload', async () => {
  state.post.mockImplementation((path: string) => Promise.resolve(path.endsWith('/read') ? ok(source()) : failed(409)));
  await open(); review(); save();
  await screen.findByText(/Medication records changed elsewhere/);
  expect((screen.getByRole('button', { name: 'Save reviewed medication list' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Reload medication records' }));
  await screen.findByLabelText('Medication entry 1'); expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe('false');
});
it('does not leak a delayed patient response into the next chart', async () => {
  let resolveFirst!: (value: unknown) => void;
  state.post.mockImplementation((_path: string, body: { patientId: string }) => body.patientId === 'p1' ? new Promise(resolve => { resolveFirst = resolve; }) : Promise.resolve(ok(source('p2'))));
  render(<MedicationReconciliationView />); fireEvent.click(await screen.findByRole('button', { name: 'Synthetic Patient' }));
  fireEvent.click(screen.getByRole('button', { name: 'Change patient' })); fireEvent.click(screen.getByRole('button', { name: 'Other Patient' }));
  await screen.findByRole('heading', { name: 'Other Patient' });
  await act(async () => resolveFirst(ok(source())));
  expect(screen.queryByRole('heading', { name: 'Synthetic Patient' })).toBeNull(); review(); save();
  await waitFor(() => expect(state.post).toHaveBeenCalledWith('/clinical/medication-reconciliation/save', expect.objectContaining({ patientId: 'p2' })));
});
it('fails closed on failed or incomplete patient and medication loads', async () => {
  state.list.mockResolvedValueOnce({ data: [], error: null, truncated: true });
  render(<MedicationReconciliationView />); await screen.findByText('Patients could not be loaded.');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  state.post.mockResolvedValue(failed()); fireEvent.click(await screen.findByRole('button', { name: 'Synthetic Patient' }));
  await screen.findByText('Medication records could not be loaded. Nothing is ready to save.');
  expect(screen.queryByRole('button', { name: 'Save reviewed medication list' })).toBeNull();
});
it.each(['fr', 'es', 'pt-BR', 'zh-Hans', 'ja', 'it'] as Language[])('translates controls and errors in %s without translating medications', async language => {
  state.language = language; const ui = translatorFor(language);
  state.post.mockImplementation((path: string) => Promise.resolve(path.endsWith('/read') ? ok(source()) : failed()));
  render(<MedicationReconciliationView />); fireEvent.click(await screen.findByRole('button', { name: 'Synthetic Patient' }));
  expect((await screen.findByLabelText(ui('Medication entry {number}', { number: 1 })) as HTMLInputElement).value).toBe('Original 5 mg daily');
  review(); fireEvent.click(screen.getByRole('button', { name: ui('Save reviewed medication list') }));
  expect((await screen.findByRole('alert')).textContent).toBe(ui('Save could not be confirmed. Retry the same changes or reload the current chart.'));
});
