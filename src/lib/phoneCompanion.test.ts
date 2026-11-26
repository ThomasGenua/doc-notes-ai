// @vitest-environment jsdom
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {PhoneCompanion} from './phoneCompanion';
const pair={id:'pair',participant:'secret',code:'123456',expiresAt:'2099-01-01'};
beforeEach(()=>{vi.useFakeTimers();Object.defineProperty(document,'hidden',{configurable:true,value:false});});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
it('never opens the phone microphone just by joining or getting approval',async()=>{
  const getUserMedia=vi.fn();vi.stubGlobal('navigator',{mediaDevices:{getUserMedia}});
  const request=vi.fn().mockImplementation(async(path:string)=>({data:path.endsWith('/join')?pair:{approved:true,phoneJoined:true,description:null},error:null}));
  const state=vi.fn(),link=new PhoneCompanion('phone',state,vi.fn(),vi.fn(),request);await link.join('invite');await vi.advanceTimersByTimeAsync(1);
  expect(getUserMedia).not.toHaveBeenCalled();expect(state).toHaveBeenCalledWith('approved');link.close();
});
it('stops a permission result arriving after close, without sending it',async()=>{
  let resolve!:(stream:MediaStream)=>void;const stop=vi.fn(),track={stop,kind:'audio',onended:null};const stream={getTracks:()=>[track],getAudioTracks:()=>[track],getVideoTracks:()=>[]};
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:()=>new Promise(r=>{resolve=r;})}});
  const request=vi.fn().mockImplementation(async(path:string)=>({data:path.endsWith('/join')?pair:{approved:true,phoneJoined:true,description:null},error:null}));
  const link=new PhoneCompanion('phone',vi.fn(),vi.fn(),vi.fn(),request);await link.join('invite');await vi.advanceTimersByTimeAsync(1);const sharing=link.share();link.close();resolve(stream as unknown as MediaStream);await sharing;expect(stop).toHaveBeenCalledOnce();
});
it('stops the microphone when the phone page is hidden',async()=>{
  const stop=vi.fn(),track={stop,kind:'audio',onended:null};const stream={getTracks:()=>[track],getAudioTracks:()=>[track],getVideoTracks:()=>[]};
  vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:async()=>stream}});
  const request=vi.fn().mockImplementation(async(path:string)=>({data:path.endsWith('/join')?pair:{approved:true,phoneJoined:true,description:null},error:null}));
  const state=vi.fn(),link=new PhoneCompanion('phone',state,vi.fn(),vi.fn(),request);await link.join('invite');await vi.advanceTimersByTimeAsync(1);await link.share();Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));expect(stop).toHaveBeenCalledOnce();expect(state).toHaveBeenCalledWith('ended');
});
it('enters a bounded reconnect state on a signalling timeout instead of ending the pair',async()=>{
  const request=vi.fn().mockImplementation((path:string)=>path.endsWith('/exchange')?new Promise(()=>{}):Promise.resolve({data:pair,error:null}));
  const state=vi.fn(),error=vi.fn(),link=new PhoneCompanion('phone',state,vi.fn(),error,request);await link.join('invite');
  await vi.advanceTimersByTimeAsync(9000);
  expect(error).not.toHaveBeenCalled();expect(state).toHaveBeenCalledWith('reconnecting');expect(state).not.toHaveBeenCalledWith('ended');
  const before=request.mock.calls.length;await vi.advanceTimersByTimeAsync(1000);
  expect(request.mock.calls.length).toBeGreaterThan(before);
  link.close();
});
