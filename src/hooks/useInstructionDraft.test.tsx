// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useInstructionDraft, type HandoutDraft } from './useInstructionDraft';
import { unsavedWork } from '@/lib/unsavedWork';
const post = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiPost: post }));
const row: HandoutDraft = { id: 'draft', source_text: 'Saved source', language: 'ja', version: 4, state: 'active', request_key: 'request' };
beforeEach(() => { post.mockReset(); });
afterEach(() => { cleanup(); unsavedWork.abandon(); });
it('keeps navigation pending after a failed save and discards only local edits', async () => {
  post.mockResolvedValueOnce({ data: row, error: null });
  const hook = renderHook(() => useInstructionDraft('patient', 'note', true));
  await waitFor(() => expect(hook.result.current.ready).toBe(true));
  act(() => hook.result.current.update({ sourceText: 'Unconfirmed edit' }));
  const go=vi.fn(), pending=unsavedWork.request(go);
  post.mockResolvedValue({ data:null,error:{status:503,message:'Offline'} });
  await act(async()=>{await unsavedWork.decide('save');});
  expect(go).not.toHaveBeenCalled(); expect(hook.result.current.sourceText).toBe('Unconfirmed edit');
  const calls=post.mock.calls.length;
  await act(async()=>{await unsavedWork.decide('discard');});
  expect(await pending).toBe(true);expect(post).toHaveBeenCalledTimes(calls);
  expect(hook.result.current.sourceText).toBe(row.source_text);expect(unsavedWork.hasDirty()).toBe(false);
});
it('security logout does not continue a save loop or queued navigation',async()=>{
  post.mockResolvedValueOnce({data:row,error:null});const hook=renderHook(()=>useInstructionDraft('patient','note',true));
  await waitFor(()=>expect(hook.result.current.ready).toBe(true));
  act(()=>hook.result.current.update({sourceText:'First'}));
  let finish!:(value:unknown)=>void;post.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const go=vi.fn(),pending=unsavedWork.request(go);let saving!:Promise<void>;
  act(()=>{saving=unsavedWork.decide('save');});
  act(()=>hook.result.current.update({sourceText:'Later'}));act(()=>unsavedWork.abandon());
  await act(async()=>{finish({data:{...row,source_text:'First',version:5},error:null});await saving;});
  expect(await pending).toBe(false);expect(go).not.toHaveBeenCalled();expect(post).toHaveBeenCalledTimes(2);
});
it('recovers acknowledged text and language from the server without browser storage', async () => {
  post.mockResolvedValue({ data: row, error: null });
  const hook = renderHook(() => useInstructionDraft('patient', 'note', true));
  await waitFor(() => expect(hook.result.current.ready).toBe(true));
  expect(hook.result.current.sourceText).toBe(row.source_text);
  expect(hook.result.current.targetLanguage).toBe('ja');
  await act(async () => { expect(await hook.result.current.save()).toEqual(row); });
  expect(post).toHaveBeenCalledTimes(1); // unchanged retry preserves submission identity
});
it('reuses a mutation key after an ambiguous save and then saves newer keystrokes', async () => {
  post.mockResolvedValueOnce({ data: row, error: null });
  const hook = renderHook(() => useInstructionDraft('patient', 'note', true));
  await waitFor(() => expect(hook.result.current.ready).toBe(true));
  act(() => hook.result.current.update({ sourceText: 'First edit' }));
  post.mockResolvedValueOnce({ data: null, error: { status: 503, message: 'Unknown save result' } });
  await act(async () => { await expect(hook.result.current.save()).rejects.toThrow(); });
  expect(hook.result.current.dirty).toBe(true);
  const first = post.mock.calls[1][1];
  act(() => hook.result.current.update({ sourceText: 'Later edit' }));
  post.mockResolvedValueOnce({ data: { ...row, source_text: 'First edit', version: 5 }, error: null });
  post.mockResolvedValueOnce({ data: { ...row, source_text: 'Later edit', version: 6 }, error: null });
  await act(async () => { await hook.result.current.save(); });
  expect(post.mock.calls[2][1]).toEqual(first);
  expect(post.mock.calls[3][1]).toMatchObject({ expectedVersion: 5, sourceText: 'Later edit' });
  expect(post.mock.calls[3][1].mutationId).not.toBe(first.mutationId);
  expect(hook.result.current.dirty).toBe(false);
});
it('keeps local edits after a stale-tab conflict and reloads only on request', async () => {
  post.mockResolvedValueOnce({ data: row, error: null });
  const hook = renderHook(() => useInstructionDraft('patient', null, true));
  await waitFor(() => expect(hook.result.current.ready).toBe(true));
  act(() => hook.result.current.update({ sourceText: 'Local edit' }));
  post.mockResolvedValueOnce({ data: null, error: { status: 409, message: 'Stale draft' } });
  await act(async () => { await expect(hook.result.current.save()).rejects.toThrow('Stale draft'); });
  expect(hook.result.current.status).toBe('conflict');
  expect(hook.result.current.sourceText).toBe('Local edit');
  post.mockResolvedValueOnce({ data: { ...row, version: 5, source_text: 'Other tab' }, error: null });
  await act(async () => { await hook.result.current.load(); });
  expect(hook.result.current.sourceText).toBe('Other tab');
  expect(hook.result.current.dirty).toBe(false);
});
it('does not reactivate a submitted tombstone returned by mutation replay', async () => {
  post.mockResolvedValueOnce({ data: row, error: null });
  const hook = renderHook(() => useInstructionDraft('patient', null, true));
  await waitFor(() => expect(hook.result.current.ready).toBe(true));
  act(() => hook.result.current.update({ sourceText: 'Local edit' }));
  post.mockResolvedValueOnce({ data: { ...row, source_text: '', state: 'submitted', version: 6 }, error: null });
  await act(async () => { await expect(hook.result.current.save()).rejects.toThrow('another tab'); });
  expect(hook.result.current.status).toBe('conflict');
  expect(post).toHaveBeenCalledTimes(2);
});
