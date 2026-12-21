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
it('ends the desktop pairing when the phone has stopped sharing', async () => {
  const request = vi.fn().mockResolvedValueOnce({ data: pair, error: null })
    .mockResolvedValue({ data: null, error: { status: 404, message: 'Pairing ended.' } });
  const state = vi.fn(), audio = vi.fn();
  const link = new PhoneCompanion('desktop', state, audio, vi.fn(), request);
  await link.create('patient', 'visit');
  await vi.advanceTimersByTimeAsync(30_000);
  expect(state).toHaveBeenLastCalledWith('ended');
  expect(state).not.toHaveBeenCalledWith('reconnecting');
  expect(audio).toHaveBeenCalledWith(null);
  expect(request.mock.calls.map(([path]) => path)).toEqual(['/companion/create', '/companion/exchange']);
});

it.each([401, 403, 404, 410])('stops phone capture when the pairing is no longer accessible (%i)', async status => {
  const stop = vi.fn(), track = { kind: 'audio', stop, onended: null };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [] };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } });
  const request = vi.fn().mockResolvedValueOnce({ data: pair, error: null })
    .mockResolvedValueOnce({ data: { approved: true, phoneJoined: true, description: null }, error: null })
    .mockResolvedValue({ data: null, error: { status, message: 'Pairing unavailable.' } });
  const state = vi.fn(), audio = vi.fn();
  const link = new PhoneCompanion('phone', state, audio, vi.fn(), request);
  await link.join('invite');
  await vi.advanceTimersByTimeAsync(1);
  await link.share();
  expect(state).toHaveBeenLastCalledWith('sharing');
  await vi.advanceTimersByTimeAsync(2_000);
  expect(stop).toHaveBeenCalledOnce();
  expect(state).toHaveBeenLastCalledWith('ended');
  expect(audio).toHaveBeenLastCalledWith(null);
  expect(vi.getTimerCount()).toBe(0);
  const calls = request.mock.calls.length;
  await vi.advanceTimersByTimeAsync(30_000);
  expect(request).toHaveBeenCalledTimes(calls);
  expect(state).not.toHaveBeenCalledWith('reconnecting');
});

it('retries a temporary desktop signalling outage while the pairing still exists', async () => {
  const request = vi.fn().mockResolvedValueOnce({ data: pair, error: null })
    .mockResolvedValueOnce({ data: null, error: { status: 503, message: 'Temporarily unavailable.' } })
    .mockResolvedValue({ data: { approved: false, phoneJoined: true, description: null }, error: null });
  const state = vi.fn(), link = new PhoneCompanion('desktop', state, vi.fn(), vi.fn(), request);
  await link.create('patient', 'visit');
  await vi.advanceTimersByTimeAsync(1);
  expect(state).toHaveBeenLastCalledWith('reconnecting');
  await vi.advanceTimersByTimeAsync(1500);
  expect(state).toHaveBeenLastCalledWith('joined');
  link.close();
});

it.each([429, 503])('keeps the pairing open after a transient response (%i)', async status => {
  const request = vi.fn().mockResolvedValueOnce({ data: pair, error: null })
    .mockResolvedValueOnce({ data: null, error: { status, message: 'Try again.' } })
    .mockResolvedValue({ data: { approved: true, phoneJoined: true, description: null }, error: null });
  const state = vi.fn();
  const link = new PhoneCompanion('phone', state, vi.fn(), vi.fn(), request);
  await link.join('invite');
  await vi.advanceTimersByTimeAsync(1_500);
  expect(state).toHaveBeenCalledWith('reconnecting');
  expect(state).toHaveBeenLastCalledWith('approved');
  link.close();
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
