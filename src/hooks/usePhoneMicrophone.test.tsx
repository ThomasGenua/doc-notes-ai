// @vitest-environment jsdom
import {act,cleanup,renderHook} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import type {CompanionState} from '@/lib/phoneCompanion';
import {usePhoneMicrophone} from './usePhoneMicrophone';

const mocks=vi.hoisted(()=>({
  apiGet:vi.fn(),
  links:[] as Array<{audio:(stream:MediaStream|null)=>void;state:(state:CompanionState)=>void;close:ReturnType<typeof vi.fn>;approve:ReturnType<typeof vi.fn>}>,
}));
vi.mock('@/lib/api/client',()=>({apiGet:mocks.apiGet}));
vi.mock('@/lib/phoneCompanion',()=>({PhoneCompanion:class {
  close=vi.fn();approve=vi.fn().mockResolvedValue(undefined);
  constructor(_role:string,public state:(state:CompanionState)=>void,public audio:(stream:MediaStream|null)=>void){mocks.links.push(this);}
  async create(){return {id:'synthetic-pair',participant:'synthetic-secret',code:'123456',expiresAt:'2099-01-01'};}
}}));
beforeEach(()=>{mocks.links.length=0;mocks.apiGet.mockResolvedValue({data:{enabled:true},error:null});});
afterEach(()=>{cleanup();vi.clearAllMocks();});
function audioStream(){
  const track=new EventTarget() as EventTarget&{stop:ReturnType<typeof vi.fn>};track.stop=vi.fn();
  const clone={getTracks:()=>[track]} as unknown as MediaStream;
  const source={getAudioTracks:()=>[{readyState:'live'}],clone:()=>clone} as unknown as MediaStream;
  return {source,track};
}
it('interrupts the active cloned track after phone loss without selecting a local microphone',async()=>{
  const {result}=renderHook(()=>usePhoneMicrophone('patient-a','visit-a','owner'));
  await act(async()=>{await result.current.start();});
  const {source,track}=audioStream(),ended=vi.fn();track.addEventListener('ended',ended);
  act(()=>mocks.links[0]!.audio(source));
  await result.current.acquire();
  act(()=>mocks.links[0]!.audio(null));
  expect(track.stop).toHaveBeenCalledOnce();expect(ended).toHaveBeenCalledOnce();expect(result.current.selected).toBe(true);
  await expect(result.current.acquire()).rejects.toThrow('no automatic fallback');
});
it('ends capture when the patient changes and ignores audio arriving from the old pairing',async()=>{
  const {result,rerender}=renderHook(({patient})=>usePhoneMicrophone(patient,'visit-a','owner'),{initialProps:{patient:'patient-a'}});
  await act(async()=>{await result.current.start();});
  const old=mocks.links[0]!,{source,track}=audioStream();act(()=>old.audio(source));await result.current.acquire();
  rerender({patient:'patient-b'});
  expect(old.close).toHaveBeenCalledOnce();expect(track.stop).toHaveBeenCalledOnce();expect(result.current.selected).toBe(false);
  act(()=>old.audio(source));await expect(result.current.acquire()).rejects.toThrow('Pair and confirm');
});
it('does not let a late approval failure stop a new patient pairing',async()=>{
  const {result,rerender}=renderHook(({patient})=>usePhoneMicrophone(patient,'visit-a','owner'),{initialProps:{patient:'patient-a'}});
  await act(async()=>{await result.current.start();});
  let reject!:(error:Error)=>void;
  mocks.links[0]!.approve.mockImplementation(()=>new Promise((_resolve,r)=>{reject=r;}));
  const oldApproval=result.current.approve();rerender({patient:'patient-b'});
  await act(async()=>{await result.current.start();});
  await act(async()=>{reject(Error('old request failed'));await oldApproval;});
  expect(mocks.links[1]!.close).not.toHaveBeenCalled();expect(result.current.error).toBe('');expect(result.current.selected).toBe(true);
});
