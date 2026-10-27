import { afterEach, describe, expect, it, vi } from 'vitest';
import { acquireCaptureSources, connectTelehealthAudio } from './captureSources';
function track(kind: string, state = 'live') { return { kind, readyState: state, onended: null, onmute: null, stop: vi.fn() }; }
function stream(tracks: ReturnType<typeof track>[]) {
  return { getTracks: () => tracks, getAudioTracks: () => tracks.filter(t => t.kind === 'audio') } as unknown as MediaStream;
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
describe('telehealth source acquisition', () => {
  it('does not ask for display permission for an in-person encounter', async () => {
    const mic = track('audio'); const media = { getUserMedia: vi.fn().mockResolvedValue(stream([mic])), getDisplayMedia: vi.fn() };
    const result = await acquireCaptureSources('microphone', { audio: true }, media as unknown as MediaDevices);
    expect(media.getDisplayMedia).not.toHaveBeenCalled(); result.stop(); expect(mic.stop).toHaveBeenCalledOnce();
  });
  it('asks for call audio before the mic and releases every track on stop', async () => {
    const mic = track('audio'), call = track('audio'), video = track('video'); const order: string[] = [];
    const media = { getDisplayMedia: vi.fn(async () => { order.push('call'); return stream([call, video]); }),
      getUserMedia: vi.fn(async () => { order.push('mic'); return stream([mic]); }) };
    const result = await acquireCaptureSources('telehealth', { audio: true }, media as unknown as MediaDevices);
    expect(order).toEqual(['call', 'mic']); result.stop();
    for (const t of [mic, call, video]) expect(t.stop).toHaveBeenCalledOnce();
  });
  it.each([{ tracks: [] }, { tracks: [track('audio', 'ended')] }])('refuses missing/ended call audio', async ({ tracks }) => {
    const video = track('video'); const media = { getDisplayMedia: vi.fn().mockResolvedValue(stream([...tracks, video])), getUserMedia: vi.fn() };
    await expect(acquireCaptureSources('telehealth', { audio: true }, media as unknown as MediaDevices)).rejects.toThrow('No live call audio');
    expect(media.getUserMedia).not.toHaveBeenCalled(); expect(video.stop).toHaveBeenCalledOnce();
  });
  it('cleans up call sharing when mic permission fails', async () => {
    const call = track('audio'); const media = { getDisplayMedia: vi.fn().mockResolvedValue(stream([call])), getUserMedia: vi.fn().mockRejectedValue(Error('denied')) };
    await expect(acquireCaptureSources('telehealth', { audio: true }, media as unknown as MediaDevices)).rejects.toThrow('denied');
    expect(call.stop).toHaveBeenCalledOnce();
  });
  it('refuses a share that ends during the microphone prompt', async () => {
    const call = track('audio'), mic = track('audio'); const media = { getDisplayMedia: vi.fn().mockResolvedValue(stream([call])),
      getUserMedia: vi.fn(async () => { call.readyState = 'ended'; return stream([mic]); }) };
    await expect(acquireCaptureSources('telehealth', { audio: true }, media as unknown as MediaDevices)).rejects.toThrow('stopped during');
    expect(mic.stop).toHaveBeenCalledOnce(); expect(call.stop).toHaveBeenCalledOnce();
  });
  it('mixes audio only, emits separate meters and disconnects without playback', () => {
    type FakeNode = { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>; gain: { value: number }; fftSize: number;
      getFloatTimeDomainData: (buffer: Float32Array) => Float32Array };
    vi.useFakeTimers(); const nodes: FakeNode[] = [], streams: unknown[][] = [];
    vi.stubGlobal('MediaStream', class { constructor(public tracks: unknown[]) { streams.push(tracks); } });
    const node = () => { const n: FakeNode = { connect: vi.fn(), disconnect: vi.fn(), gain: { value: 1 }, fftSize: 0,
      getFloatTimeDomainData: (buffer: Float32Array) => buffer.fill(0.1) }; nodes.push(n); return n; };
    const context = { createMediaStreamSource: node, createAnalyser: node, createGain: node } as unknown as AudioContext;
    const mic = track('audio'), call = track('audio'), video = track('video'), destination = {} as AudioNode;
    const levels = vi.fn(); const dispose = connectTelehealthAudio(context, { microphone: stream([mic]), call: stream([call, video]), stop: vi.fn() }, destination, levels);
    expect(streams).toEqual([[mic], [call]]); expect(nodes[2].gain.value).toBe(0.5);
    expect(nodes[2].connect).toHaveBeenCalledWith(destination); expect(nodes[5].connect).toHaveBeenCalledWith(destination);
    vi.advanceTimersByTime(250); expect(levels).toHaveBeenCalledOnce(); dispose();
    nodes.forEach(n => expect(n.disconnect).toHaveBeenCalledOnce()); vi.advanceTimersByTime(250); expect(levels).toHaveBeenCalledOnce();
  });
});
