// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useLetterDraft, type LetterDraftPayload } from './useLetterDraft';
import { unsavedWork } from '@/lib/unsavedWork';
const post=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/api/client',()=>({apiPost:post}));
const blank:LetterDraftPayload={title:'',text:'',fileName:'',documentLanguage:'en',recipient:'',contactId:null,contactSnapshot:{},templateId:null,templateVersion:null,templateName:'',sourceNoteId:null,fields:{},attachmentIds:[],derivedFromLetterId:null,applySignature:false};
const restore=vi.fn();
const reply=(body:Record<string,unknown>)=>({data:{draft:{id:body.id,patient_id:body.patientId,version:Number(body.expectedVersion)+1,state:'active'}},error:null});
beforeEach(()=>{restore.mockReset();post.mockReset().mockImplementation(async(path,body)=>path.endsWith('draft-list')?{data:{items:[]},error:null}:reply(body));});
afterEach(()=>{cleanup();unsavedWork.abandon();});
const mount=()=>renderHook(({payload,patientId})=>useLetterDraft({payload,patientId,kind:'work_note',onRestore:restore}),{initialProps:{payload:blank,patientId:'patient'}});
it('guards pre-composition form fields as well as generated letter text',async()=>{
  const hook=mount();expect(unsavedWork.hasDirty()).toBe(false);
  hook.rerender({payload:{...blank,fields:{form:{reason:'Synthetic reason'}}},patientId:'patient'});
  expect(unsavedWork.hasDirty()).toBe(true);const go=vi.fn(),pending=unsavedWork.request(go);
  await act(async()=>{await unsavedWork.decide('save');});
  expect(await pending).toBe(true);expect(go).toHaveBeenCalledOnce();
  expect(post.mock.calls.find(([path])=>path.endsWith('draft-save'))?.[1].fields.form.reason).toBe('Synthetic reason');
});
it('retries the identical ID, version, mutation and payload before saving newer edits',async()=>{
  const hook=mount();hook.rerender({payload:{...blank,text:'First'},patientId:'patient'});
  post.mockResolvedValueOnce({error:{status:503,message:'Lost response'},data:null});
  await act(async()=>{expect(await hook.result.current.retry()).toBe(false);});
  const first=post.mock.calls.find(([path])=>path.endsWith('draft-save'))![1];
  hook.rerender({payload:{...blank,text:'Later'},patientId:'patient'});
  await act(async()=>{expect(await hook.result.current.retry()).toBe(true);});
  const saves=post.mock.calls.filter(([path])=>path.endsWith('draft-save')).map(([,body])=>body);
  expect(saves[1]).toEqual(first);expect(saves[2]).toMatchObject({id:first.id,expectedVersion:1,text:'Later'});
  expect(saves[2].mutationId).not.toBe(first.mutationId);expect(unsavedWork.hasDirty()).toBe(false);
});
it('keeps conflicts visible and discard does not call the server discard endpoint',async()=>{
  const hook=mount();hook.rerender({payload:{...blank,text:'Local'},patientId:'patient'});
  post.mockResolvedValueOnce({error:{status:409,message:'Changed elsewhere'},data:null});
  const go=vi.fn(),pending=unsavedWork.request(go);
  await act(async()=>{await unsavedWork.decide('save');});expect(go).not.toHaveBeenCalled();
  expect(hook.result.current.conflict).toBe(true);const count=post.mock.calls.length;
  await act(async()=>{await unsavedWork.decide('save');});expect(post).toHaveBeenCalledTimes(count);
  await act(async()=>{await unsavedWork.decide('discard');});expect(await pending).toBe(true);
  expect(restore).toHaveBeenCalledWith(blank);expect(post).toHaveBeenCalledTimes(count);
});
it('abandonment stops late responses from saving newer text or navigating',async()=>{
  const hook=mount();hook.rerender({payload:{...blank,text:'First'},patientId:'patient'});
  let finish!:(value:unknown)=>void;post.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const go=vi.fn(),pending=unsavedWork.request(go);let saving!:Promise<void>;
  act(()=>{saving=unsavedWork.decide('save');});
  const body=post.mock.calls.find(([path])=>path.endsWith('draft-save'))![1];
  hook.rerender({payload:{...blank,text:'Later'},patientId:'patient'});act(()=>unsavedWork.abandon());
  await act(async()=>{finish(reply(body));await saving;});
  expect(await pending).toBe(false);expect(go).not.toHaveBeenCalled();expect(post.mock.calls.filter(([path])=>path.endsWith('draft-save'))).toHaveLength(1);
});
it('does not publish a late save into another patient session',async()=>{
  const hook=mount();hook.rerender({payload:{...blank,text:'First'},patientId:'patient'});
  let finish!:(value:unknown)=>void;post.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  let saving!:Promise<boolean>;act(()=>{saving=hook.result.current.retry();});
  const body=post.mock.calls.find(([path])=>path.endsWith('draft-save'))![1];
  hook.rerender({payload:blank,patientId:'other'});
  await act(async()=>{finish(reply(body));expect(await saving).toBe(false);});
  await waitFor(()=>expect(hook.result.current.draftId).toBe(null));expect(unsavedWork.hasDirty()).toBe(false);
});
it('withdraws a prior saved label as soon as the text changes, before autosave starts', async () => {
  const hook = mount();
  const initial = { payload: { ...blank, recipient: 'School' }, patientId: 'patient' };
  hook.rerender(initial);
  await act(async () => { expect(await hook.result.current.flush()).toBe(true); });
  expect(hook.result.current.status).toBe('saved');

  const composed = { ...initial, payload: { ...initial.payload, text: 'New letter' } };
  hook.rerender(composed);
  expect(unsavedWork.hasDirty()).toBe(true);
  expect(hook.result.current.status).toBe('unsaved');
  expect(post.mock.calls.filter(([path]) => path.endsWith('draft-save'))).toHaveLength(1);
  hook.rerender(initial);
  expect(hook.result.current.status).toBe('saved');
  hook.rerender(composed);
  await act(async () => { expect(await hook.result.current.flush()).toBe(true); });
  expect(hook.result.current.status).toBe('saved');
  expect(unsavedWork.hasDirty()).toBe(false);
});

it('flushes pending edits at once and sends nothing when there are none',async()=>{
  const hook=mount();
  await act(async()=>{expect(await hook.result.current.flush()).toBe(true);});
  expect(post.mock.calls.some(([path])=>path.endsWith('draft-save'))).toBe(false);expect(hook.result.current.status).toBe('idle');
  hook.rerender({payload:{...blank,text:'Edited'},patientId:'patient'});expect(unsavedWork.hasDirty()).toBe(true);
  await act(async()=>{expect(await hook.result.current.flush()).toBe(true);});
  expect(post.mock.calls.filter(([path])=>path.endsWith('draft-save')).at(-1)?.[1]).toMatchObject({text:'Edited'});
  expect(unsavedWork.hasDirty()).toBe(false);
});
