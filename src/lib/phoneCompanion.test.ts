// @vitest-environment jsdom
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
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
describe('sending the buffered audio', () => {
  const joined = async (handoff: () => Promise<{ recordingId: string; uploaded: number; verified: true }>) => {
    let chunks = 2;
    const queue = {
      usage: vi.fn(async () => ({ durationMs: chunks * 1000, byteLength: chunks, chunkCount: chunks, warning: false })),
      wipe: vi.fn(async () => { chunks = 0; }),
    };
    const usage = vi.fn(), state = vi.fn();
    const request = vi.fn().mockImplementation(async (path: string) => ({ data: path.endsWith('/join') ? pair : { approved: true, phoneJoined: true, description: null }, error: null }));
    const link = new PhoneCompanion('phone', state, vi.fn(), vi.fn(), request);
    await link.join('invite');
    link.setOfflineQueue(queue as never, 'visit', usage, handoff);
    return { link, queue, usage, state, sentAll: () => { chunks = 0; }, left: (count: number) => { chunks = count; } };
  };
  const done = { recordingId: 'r', uploaded: 2, verified: true as const };

  it('still works after locking the phone has ended the pairing', async () => {
    const phone = await joined(async () => { phone.sentAll(); return done; });
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(phone.link.isEnded).toBe(true);
    await expect(phone.link.sendToDesktopReview()).resolves.toEqual(done);
    expect(phone.queue.wipe).toHaveBeenCalledOnce();
    expect(phone.usage).toHaveBeenLastCalledWith(expect.objectContaining({ chunkCount: 0 }));
  });

  it('keeps the queue and the pairing while anything is still on the phone', async () => {
    const phone = await joined(async () => { phone.left(1); return done; });
    await phone.link.sendToDesktopReview();
    expect(phone.queue.wipe).not.toHaveBeenCalled();
    expect(phone.link.isEnded).toBe(false);
    expect(phone.usage).toHaveBeenLastCalledWith(expect.objectContaining({ chunkCount: 1 }));
    phone.link.close();
  });

  it('keeps everything when the handoff fails, and can be tried again', async () => {
    let online = false;
    const phone = await joined(async () => { if (!online) throw new Error('offline'); phone.sentAll(); return done; });
    await expect(phone.link.sendToDesktopReview()).rejects.toThrow('offline');
    expect(phone.queue.wipe).not.toHaveBeenCalled();
    expect(phone.link.isEnded).toBe(false);
    online = true;
    await expect(phone.link.sendToDesktopReview()).resolves.toEqual(done);
    expect(phone.link.isEnded).toBe(true);
  });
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
