// @vitest-environment jsdom
import { afterEach,beforeEach,describe,it,expect,vi } from 'vitest';
import { act,cleanup,renderHook } from '@testing-library/react';
const api=vi.hoisted(()=>({post:vi.fn()}));
vi.mock('@/lib/api/client',()=>({apiPost:api.post}));
import { usePdfDraft } from './usePdfDraft';
const initial={id:'draft',patient_id:'patient',template_id:'template',answers:{answer:'Original'},reviewed:['answer'],state:'draft' as const,version:1};
beforeEach(()=>{vi.useFakeTimers();api.post.mockReset();});afterEach(()=>{cleanup();vi.useRealTimers();});
describe('durable original-form drafts',()=>{
  it('saves changes after a pause, without browser storage',async()=>{
    const storage=vi.spyOn(Storage.prototype,'setItem');
    api.post.mockImplementation(async(_path,body)=>({data:{item:{...initial,...body,version:body.version+1}}}));
    const {result}=renderHook(()=>usePdfDraft(initial));
    act(()=>result.current.update({answers:{answer:'Edited'},reviewed:[]}));
    expect(result.current.dirty).toBe(true);
    await act(async()=>{await vi.advanceTimersByTimeAsync(700);});
    expect(api.post).toHaveBeenCalledWith('/clinical/connected/pdf/save-draft',expect.objectContaining({patientId:'patient',templateId:'template',version:1,answers:{answer:'Edited'},reviewed:[]}));
    expect(result.current.status).toBe('saved');expect(result.current.version).toBe(2);expect(storage).not.toHaveBeenCalled();storage.mockRestore();
  });
  it('serializes edits made during a save against the newly acknowledged version',async()=>{
    let finish!:(v:unknown)=>void;
    api.post.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockImplementation(async(_path,body)=>({data:{item:{...initial,...body,version:body.version+1}}}));
    const {result}=renderHook(()=>usePdfDraft(initial));
    act(()=>result.current.update({answers:{answer:'First'},reviewed:[]}));
    let save!:Promise<unknown>;act(()=>{save=result.current.save();});
    act(()=>result.current.update({answers:{answer:'Second'},reviewed:[]}));
    await act(async()=>{finish({data:{item:{...initial,version:2,answers:{answer:'First'},reviewed:[]}}});await save;});
    expect(api.post.mock.calls[1][1]).toMatchObject({version:2,answers:{answer:'Second'}});expect(result.current.status).toBe('saved');
  });
  it('reconciles an ambiguous save with the same key before submitting later edits',async()=>{
    api.post.mockResolvedValueOnce({error:{status:503,message:'Retry'}}).mockImplementation(async(_path,body)=>({data:{item:{...initial,...body,version:body.version+1}}}));
    const {result}=renderHook(()=>usePdfDraft(initial));
    act(()=>result.current.update({answers:{answer:'First'},reviewed:[]}));
    await act(async()=>{await result.current.save();});expect(result.current.status).toBe('failed');
    act(()=>result.current.update({answers:{answer:'Later'},reviewed:[]}));
    await act(async()=>{await result.current.save();});
    expect(api.post.mock.calls[1][1]).toEqual(api.post.mock.calls[0][1]);expect(api.post.mock.calls[2][1]).toMatchObject({version:2,answers:{answer:'Later'}});
  });
  it('keeps unsaved input after a conflict and refuses automatic overwrite',async()=>{
    api.post.mockResolvedValue({error:{status:409,message:'Changed elsewhere'}});
    const {result}=renderHook(()=>usePdfDraft(initial));act(()=>result.current.update({answers:{answer:'Local answer'},reviewed:[]}));
    await act(async()=>{await result.current.save();});
    expect(result.current.status).toBe('conflict');expect(result.current.answers.answer).toBe('Local answer');
    await act(async()=>{await result.current.save();await vi.advanceTimersByTimeAsync(2000);});expect(api.post).toHaveBeenCalledTimes(1);
    const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);expect(event.defaultPrevented).toBe(true);
  });
});
