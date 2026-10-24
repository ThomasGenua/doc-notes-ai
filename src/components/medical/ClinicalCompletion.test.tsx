// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { unsavedWork } from '@/lib/unsavedWork';
import { emptyCarePayload } from '@/lib/careCases';
const api = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiPost: api.post }));
vi.mock('./PatientConversationInbox', () => ({ ConversationEditor: () => <div>Conversation</div> }));
vi.mock('./MedicationComparisonPanel', () => ({ MedicationComparisonPanel: () => <div>Medication comparison</div> }));
vi.mock('./TaskLifecycleControls', () => ({ TaskLifecycleControls: () => <div>Task lifecycle</div> }));
vi.mock('./VisitPacketPanel', () => ({ VisitPacketPanel: () => <div>Visit packet</div> }));
import { ResultCommunication } from './ResultCommunication';
import { CareCaseEditor } from './CareCaseWorkspace';
import { FormRenewalComparison } from './FormRenewalComparison';
import { CareCatalog } from './CareCatalog';
const disabled = (element: HTMLElement) => (element as HTMLButtonElement).disabled;
const patient = { first_name: 'Synthetic', last_name: 'Patient', date_of_birth: '1980-01-01' };
const prepared = { patient, patientIdentityHash: 'identity', accountsHash: 'roster', sourceHash: 'source',
  sourceCurrent: true, reviewed: true, accounts: [{ id: 'account', email: 'synthetic@example.test' }],
  draft: { body: 'Reviewed synthetic message', version: 2 }, work: null, releases: [], history: [], nextCursor: null };
beforeEach(() => { api.post.mockReset(); });
afterEach(() => { cleanup(); unsavedWork.abandon(); vi.restoreAllMocks(); });
describe('result communication', () => {
  it('does not send while preparing, binds confirmations and reuses a failed request', async () => {
    api.post.mockResolvedValueOnce({ data: prepared });
    render(<ResultCommunication id="result" patientId="patient" disabled={false}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Review saved response and recipients' }));
    const send = await screen.findByRole('button', { name: 'Send reviewed response to portal' });
    expect(disabled(send)).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(disabled(send)).toBe(false);
    fireEvent.change(screen.getByLabelText('Communication follow-up date'), { target: { value: '2099-01-01' } });
    expect(disabled(send)).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    api.post.mockResolvedValue({ error: { message: 'Synthetic connection failure' } });
    fireEvent.click(send); await screen.findByText('Synthetic connection failure');
    const first = api.post.mock.calls.at(-1);
    fireEvent.click(send); await waitFor(() => expect(api.post).toHaveBeenCalledTimes(3));
    expect(api.post.mock.calls.at(-1)).toEqual(first);
    expect(first?.[1]).toMatchObject({ draftVersion: 2, accountsHash: 'roster', patientIdentityHash: 'identity', followUpOn: '2099-01-01' });
    expect(screen.getByText('Reviewed synthetic message')).toBeTruthy();
  });
  it.each([{ reviewed: false }, { sourceCurrent: false }, { accounts: [] }, { releases: [{ id: 'release', message_id: 'm', draft_version: 2 }] }])('blocks unsafe send: %j', async patch => {
    api.post.mockResolvedValue({ data: { ...prepared, ...patch } });
    render(<ResultCommunication id="result" patientId="patient" disabled={false}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Review saved response and recipients' }));
    const send = await screen.findByRole('button', { name: 'Send reviewed response to portal' });
    fireEvent.click(screen.getByRole('checkbox')); expect(disabled(send)).toBe(true);
  });
});
describe('clinical workspace', () => {
  const payload = emptyCarePayload();
  const detail = { item: { id: 'case', kind: 'discharge', title: 'Synthetic review', state: 'open', version: 1, due_on: null, payload }, sources: [], stale: [], tasks: [], unavailable: false, history: [], nextCursor: null };
  const context = { patient, patientIdentityHash: 'identity', summary: { current_medications: [], allergies: [] }, items: [], nextCursor: null };
  function open(value = detail) {
    api.post.mockImplementation(async (path: string) => ({ data: path.endsWith('/context') ? context : value }));
    render(<CareCaseEditor patientId="patient" id="case" kind="discharge" existing onSaved={() => undefined}/>);
  }
  it('requires review after an edit and preserves failed saves', async () => {
    open(); await screen.findByDisplayValue('Synthetic review');
    await waitFor(() => expect(screen.getByText(/Synthetic Patient/)).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Workspace title'), { target: { value: 'Synthetic edited review' } });
    const save = screen.getByRole('button', { name: 'Save reviewed workspace' });
    expect(disabled(save)).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /I verified the patient, source links/ }));
    api.post.mockResolvedValue({ error: { message: 'Workspace changed; reload.' } });
    fireEvent.click(save); await screen.findByText('Workspace changed; reload.');
    expect(screen.getByDisplayValue('Synthetic edited review')).toBeTruthy();
    expect(api.post.mock.calls.at(-1)?.[1]).toMatchObject({ version: 1, patientIdentityHash: 'identity', confirmed: true });
  });
  it('rechecks the server before preparing a worksheet and refuses stale data', async () => {
    open(); await screen.findByDisplayValue('Synthetic review');
    await waitFor(() => expect(screen.getByText(/Synthetic Patient/)).toBeTruthy());
    api.post.mockResolvedValueOnce({ data: { ...detail, stale: ['changed-source'] } });
    fireEvent.click(screen.getByRole('button', { name: 'Prepare source-linked worksheet' }));
    await screen.findByText('A linked source or workspace changed. Reload and review before preparing a worksheet.');
    expect(screen.queryByText('Unapproved worksheet — review before reuse')).toBeNull();
  });
  it('withholds unavailable copied content and offers explicit reconciliation', async () => {
    open({ ...detail, unavailable: true });
    await screen.findByText(/A linked source is unavailable or withdrawn/);
    expect(screen.queryByDisplayValue('Synthetic review')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Prepare source-linked worksheet' })).toBeNull();
    expect(disabled(screen.getByRole('button', { name: 'Close reconciled unavailable workspace' }))).toBe(true);
  });
});
describe('catalog and prior form answers', () => {
  it('copies only factual historical answers through an explicit review action', async () => {
    const onUse = vi.fn(), fields = [{ name: 'name', label: 'Name', answerKind: 'factual' as const, required: true }, { name: 'opinion', label: 'Opinion', answerKind: 'judgment' as const, required: true }];
    api.post.mockImplementation(async (path: string) => ({ data: path.endsWith('/form-context') ? { catalog: [], copies: [{ id: 'copy', created_at: '2026-01-01' }], nextCursor: null } : { createdAt: '2026-01-01', fields: fields.map(field => ({ ...field, prior: `Old ${field.name}` })) } }));
    render(<FormRenewalComparison patientId="patient" template={{ id: 'template', name: 'Synthetic form', fields }} answers={{}} onUse={onUse}/>);
    fireEvent.click(screen.getByText('Form revision and previous completion'));
    fireEvent.click(screen.getByRole('button', { name: 'Check catalog and previous copies' }));
    fireEvent.click(await screen.findByRole('button', { name: /Compare completed copy/ }));
    const copy = await screen.findByRole('button', { name: 'Copy historical fact for review' });
    expect(screen.getAllByRole('button', { name: 'Copy historical fact for review' })).toHaveLength(1);
    expect(onUse).not.toHaveBeenCalled(); fireEvent.click(copy);
    expect(onUse).toHaveBeenCalledWith('name', 'Old name');
    fireEvent.click(screen.getByRole('button', { name: 'Prepare missing-information list' }));
    expect(screen.getByText(/Unsent missing-information list/)).toBeTruthy();
    expect(api.post.mock.calls.every(([path]) => !path.includes('/send'))).toBe(true);
  });
  it('identifies public official forms as reference-only', async () => {
    api.post.mockResolvedValue({ data: { items: [], nextCursor: null, references: [{ key: 'ref', name: 'Official blank', sourceUrl: 'https://www.canada.ca/', revision: 'test', checkedOn: '2026-10-20' }] } });
    render(<CareCatalog kind="form" onChoose={() => undefined}/>);
    fireEvent.click(screen.getByText('Canadian forms catalog'));
    fireEvent.click(screen.getByRole('button', { name: 'Browse catalog' }));
    await screen.findByRole('link', { name: 'Official blank' });
    expect(screen.getByText(/Reference only — not qualified/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use for review' })).toBeNull();
  });
});
