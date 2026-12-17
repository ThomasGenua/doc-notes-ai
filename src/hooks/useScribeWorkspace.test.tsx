// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ScribeWorkspacePayload } from '@/lib/scribeWorkspace';
import { unsavedWork } from '@/lib/unsavedWork';
const post = vi.fn();
vi.mock('@/lib/api/client', () => ({ apiPost: (...args: unknown[]) => post(...args) }));
const { useScribeWorkspace } = await import('./useScribeWorkspace');
const empty: ScribeWorkspacePayload = { transcript: '', note: '', aiDraft: '', turns: [], preferences: { templateId: null, encounterLanguage: null, noteLanguage: null },
  sections: [{ heading: 'Plan', role: 'plan' }], templateName: null, isDraft: false, lockedSections: [], includedRecordingIds: [], review: null };
const restore = vi.fn();
const answer = (body: Record<string, unknown>) => ({ data: { id: 'workspace', patient_id: 'patient', appointment_id: null, owner_session: body.sessionId,
  version: Number(body.expectedVersion) + 1, payload: body.payload, state: 'active', updated_at: '2026-09-27' }, error: null });
beforeEach(() => { restore.mockReset(); post.mockReset().mockImplementation(async (path, body) => path.endsWith('/load') ? { data: null, error: null } : answer(body)); });
afterEach(()=>{unsavedWork.abandon();cleanup();});
const mount = () => renderHook(({ value }) => useScribeWorkspace('patient', undefined, 'physician', value, restore), { initialProps: { value: empty } });
it('commits recovered text before displaying it and retries a lost acknowledgement with immutable contents', async () => {
  const hook = mount(); await waitFor(() => expect(hook.result.current.writable).toBe(true));
  const source = { recordingId: 'recording', visitId: 'original-visit' };
  post.mockResolvedValueOnce({ error: { status: 503, message: 'Lost acknowledgement' } });
  await act(async () => { await expect(hook.result.current.recoverDesktop('Reviewed original text', source)).rejects.toThrow(); });
  expect(restore).not.toHaveBeenCalled(); expect(hook.result.current.recoveryPending).toBe(true);
  const request = post.mock.calls.at(-1)![1]; expect(request.createId).toBe(source.visitId);
  post.mockImplementationOnce(async (_path, body) => ({ ...answer(body), data: { ...answer(body).data, id: source.visitId } }));
  await act(async () => { await hook.result.current.recoverDesktop('Changed during retry', source); });
  expect(post.mock.calls.at(-1)![1]).toEqual(request);
  expect(restore).toHaveBeenCalledWith({ ...empty, transcript: 'Reviewed original text' });
  expect(hook.result.current.captureId).toBe(source.visitId); expect(hook.result.current.recoveryPending).toBe(false);
});
it('does not publish an import acknowledgement after desktop lock', async () => {
  const hook = mount(); await waitFor(() => expect(hook.result.current.writable).toBe(true));
  let resolve!: (value: unknown) => void;
  post.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  let importing!: Promise<void>;
  act(() => { importing = hook.result.current.recoverDesktop('Recovered text', { recordingId: 'recording', visitId: 'visit' }); });
  act(() => window.dispatchEvent(new Event('gptdoc:desktop-lock')));
  await act(async () => { resolve(answer(post.mock.calls.at(-1)![1])); await expect(importing).rejects.toThrow(/locked/); });
  expect(restore).not.toHaveBeenCalled();
});
it('keeps navigation blocked after a failed save and discards only unconfirmed local changes',async()=>{
  const hook=mount();await waitFor(()=>expect(hook.result.current.writable).toBe(true));
  hook.rerender({value:{...empty,note:'Unsaved clinical text'}});
  const leave=vi.fn();void unsavedWork.request(leave);
  post.mockResolvedValueOnce({data:null,error:{status:503,message:'offline'}});
  await act(async()=>{await unsavedWork.decide('save');});
  expect(leave).not.toHaveBeenCalled();expect(unsavedWork.hasDirty()).toBe(true);
  await act(async()=>{await unsavedWork.decide('discard');});
  expect(leave).toHaveBeenCalledOnce();expect(restore).toHaveBeenCalledWith(empty);
  expect(post.mock.calls.some(([path])=>path.endsWith('/discard')||path.endsWith('/attach'))).toBe(false);
});
it('security exit suppresses a late save and cancels queued navigation',async()=>{
  const hook=mount();await waitFor(()=>expect(hook.result.current.writable).toBe(true));
  hook.rerender({value:{...empty,note:'First'}});
  let finish!:(value:unknown)=>void;
  post.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const leave=vi.fn();void unsavedWork.request(leave);
  let deciding!:Promise<void>;act(()=>{deciding=unsavedWork.decide('save');});
  hook.rerender({value:{...empty,note:'Later'}});
  unsavedWork.abandon();
  await act(async()=>{finish(answer(post.mock.calls.at(-1)![1]));await deciding;});
  expect(leave).not.toHaveBeenCalled();expect(restore).not.toHaveBeenCalled();
  expect(post.mock.calls.filter(([path])=>path.endsWith('/save'))).toHaveLength(1);
});
it('autosaves a live bookmark before the first transcript arrives', async () => {
  const hook = mount();
  await waitFor(() => expect(hook.result.current.writable).toBe(true));
  const markers = [{id:crypto.randomUUID(),kind:'question' as const,recording:{capture:crypto.randomUUID(),second:7},range:null,reviewed:false}];
  hook.rerender({value:{...empty,markers}});
  expect(hook.result.current.dirty).toBe(true);
  await waitFor(() => expect(hook.result.current.status).toBe('saved'),{timeout:4000});
  expect(post.mock.calls.find(([path])=>path.endsWith('/save'))?.[1]).toMatchObject({
    patientId:'patient',expectedVersion:0,payload:{transcript:'',note:'',markers},
  });
});
it('saves complete text and locks on the scoped server, never in browser storage', async () => {
  const storage = vi.spyOn(Storage.prototype, 'setItem');
  const hook = mount(); await waitFor(() => expect(hook.result.current.writable).toBe(true));
  hook.rerender({ value: { ...empty, note: 'Plan: reviewed', transcript: 'Source', lockedSections: ['Plan'] } });
  await act(async () => { await hook.result.current.save(); });
  expect(hook.result.current.status).toBe('saved');
  expect(post.mock.calls.find(([path]) => path.endsWith('/save'))?.[1]).toMatchObject({ patientId: 'patient', expectedVersion: 0, payload: { note: 'Plan: reviewed', lockedSections: ['Plan'] } });
  expect(storage).not.toHaveBeenCalled(); storage.mockRestore();
});
it('retries an immutable lost-ack batch before saving later edits', async () => {
  const hook = mount(); await waitFor(() => expect(hook.result.current.writable).toBe(true));
  hook.rerender({ value: { ...empty, note: 'First' } });
  post.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
  await act(async () => { await expect(hook.result.current.save()).rejects.toThrow('offline'); });
  const first = post.mock.calls.find(([path]) => path.endsWith('/save'))![1];
  hook.rerender({ value: { ...empty, note: 'Second' } });
  await act(async () => { await hook.result.current.save(); });
  const saves = post.mock.calls.filter(([path]) => path.endsWith('/save')).map(([, body]) => body);
  expect(saves[1]).toEqual(first); expect(saves[2].payload.note).toBe('Second'); expect(saves[2].expectedVersion).toBe(1);
  expect(hook.result.current.dirty).toBe(false);
});
it('requires explicit takeover before restoring a remote visit', async () => {
  const remote = answer({ sessionId: 'other', expectedVersion: 4, payload: { ...empty, note: 'Remote' } }).data;
  post.mockImplementation(async (path, body) => path.endsWith('/load') ? { data: remote, error: null } : { data: { ...remote, owner_session: body.sessionId, version: 6 }, error: null });
  const hook = mount(); await waitFor(() => expect(hook.result.current.status).toBe('resume'));
  expect(restore).not.toHaveBeenCalled(); expect(hook.result.current.writable).toBe(false);
  await act(async () => { await hook.result.current.takeover(); });
  expect(restore).toHaveBeenCalledWith(remote.payload);
  expect(post.mock.calls.find(([path]) => path.endsWith('/takeover'))?.[1]).toMatchObject({ expectedVersion: 5, confirmPatient: true });
});
it('stops saving after a version conflict without overwriting local edits', async () => {
  const hook = mount(); await waitFor(() => expect(hook.result.current.writable).toBe(true));
  hook.rerender({ value: { ...empty, note: 'Local edit' } });
  post.mockResolvedValueOnce({ data: null, error: { status: 409, message: 'Changed elsewhere' } });
  await act(async () => { await expect(hook.result.current.save()).rejects.toThrow('Changed elsewhere'); });
  expect(hook.result.current.status).toBe('conflict'); expect(hook.result.current.writable).toBe(false); expect(hook.result.current.dirty).toBe(true);
  expect(restore).not.toHaveBeenCalled();
});
it('reconciles the identical attachment after a lost acknowledgement', async () => {
  const hook = mount(); await waitFor(() => expect(hook.result.current.writable).toBe(true));
  hook.rerender({ value: { ...empty, note: 'Plan: saved' } });
  await act(async () => { await hook.result.current.save(); });
  post.mockResolvedValueOnce({ data: null, error: { message: 'response lost' } });
  await act(async () => { await expect(hook.result.current.close('attach', { notes: 'Plan: saved' })).rejects.toThrow(); });
  const pending = post.mock.calls.at(-1)![1];
  post.mockResolvedValueOnce({ data: { ...answer(pending).data, note_id: 'saved-note', state: 'attached' }, error: null });
  await act(async () => { await hook.result.current.close('attach'); });
  expect(post.mock.calls.at(-1)![1]).toEqual(pending); expect(hook.result.current.status).toBe('closed');
});

it('allows corrected contents after the server definitively rejects a payload', async () => {
  const hook = mount(); await waitFor(() => expect(hook.result.current.writable).toBe(true));
  hook.rerender({ value: { ...empty, note: 'Rejected' } });
  post.mockResolvedValueOnce({ data: null, error: { status: 400, message: 'Invalid contents' } });
  await act(async () => { await expect(hook.result.current.save()).rejects.toThrow(); });
  hook.rerender({ value: { ...empty, note: 'Corrected' } });
  await act(async () => { await hook.result.current.save(); });
  expect(post.mock.calls.at(-1)![1].payload.note).toBe('Corrected');
  expect(hook.result.current.status).toBe('saved');
});

it('does not publish a delayed close result into a different chart', async () => {
  const hook = renderHook(({ patient, value }) => useScribeWorkspace(patient, undefined, 'physician', value, restore), {
    initialProps: { patient: 'first-patient', value: empty },
  });
  await waitFor(() => expect(hook.result.current.writable).toBe(true));
  hook.rerender({ patient: 'first-patient', value: { ...empty, note: 'First chart' } });
  await act(async () => { await hook.result.current.save(); });
  let finish!: (value: unknown) => void;
  post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  let closing!: ReturnType<typeof hook.result.current.close>;
  act(() => { closing = hook.result.current.close('attach', { notes: 'First chart' }); });
  await waitFor(() => expect(hook.result.current.pendingClose).toBe('attach'));
  hook.rerender({ patient: 'second-patient', value: empty });
  await waitFor(() => expect(hook.result.current.writable).toBe(true));
  expect(hook.result.current.pendingClose).toBeNull();
  await act(async () => { finish({ data: { state: 'attached', note_id: 'old-note' }, error: null }); await closing; });
  expect(hook.result.current.status).toBe('idle'); expect(hook.result.current.row).toBeNull();
});

it('keeps working locally when the saved-visit service cannot be loaded, and saves what was captured once it can', async () => {
  post.mockImplementation(async (path) => path.endsWith('/load') ? { data: null, error: { status: 503, message: 'Workspace service unavailable' } } : { data: null, error: { message: 'unreachable' } });
  const hook = mount();
  await waitFor(() => expect(hook.result.current.status).toBe('unavailable'));
  // Not locked: the caller keeps recording, and is told why nothing is saved.
  expect(hook.result.current.localOnly).toBe(true);
  expect(hook.result.current.error).toBe('Workspace service unavailable');
  expect(hook.result.current.writable).toBe(false);
  // Text captured in the meantime produces no request and no error.
  hook.rerender({ value: { ...empty, transcript: 'Captured while offline' } });
  await new Promise(resolve => setTimeout(resolve, 1200));
  expect(post.mock.calls.some(([path]) => path.endsWith('/save'))).toBe(false);
  // Closing the tab would lose it, so it says so.
  const leave = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(leave);
  expect(leave.defaultPrevented).toBe(true);

  post.mockImplementation(async (path, body) => path.endsWith('/load') ? { data: null, error: null } : answer(body));
  await act(async () => { await hook.result.current.load(); });
  await waitFor(() => expect(hook.result.current.localOnly).toBe(false));
  expect(hook.result.current.writable).toBe(true);
  // The text captured while offline becomes the visit's first save.
  await waitFor(() => expect(post.mock.calls.find(([path]) => path.endsWith('/save'))?.[1]).toMatchObject({ expectedVersion: 0, payload: { transcript: 'Captured while offline' } }), { timeout: 3000 });
});

it('shows a visit that was already attached as closed, with its note, instead of an empty editor', async () => {
  post.mockImplementation(async (path) => path.endsWith('/load')
    ? { data: { id: 'workspace', patient_id: 'patient', appointment_id: null, owner_session: 'other', version: 4, payload: {}, state: 'attached', note_id: 'saved-note', updated_at: '2026-09-27' }, error: null }
    : { data: null, error: { message: 'unexpected' } });
  const hook = mount();
  await waitFor(() => expect(hook.result.current.status).toBe('closed'));
  expect(hook.result.current.row?.note_id).toBe('saved-note');
  expect(hook.result.current.writable).toBe(false);
  // Typing into the closed screen must not create a second visit.
  hook.rerender({ value: { ...empty, note: 'Second attempt' } });
  await new Promise(resolve => setTimeout(resolve, 1200));
  expect(post.mock.calls.some(([path]) => path.endsWith('/save'))).toBe(false);
});
