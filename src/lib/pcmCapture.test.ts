import { describe, it, expect, vi, afterEach } from 'vitest';
import { appendPcmChunks, pcmResampler, createPcmCapture } from './pcmCapture';
afterEach(() => vi.unstubAllGlobals());
describe('streaming PCM capture', () => {
  it('packs a long recording and never extends a tail already sent to storage', () => {
    const chunks: Int16Array[] = [];
    for (let i = 0; i < 60 * 16000; i += 40) appendPcmChunks(chunks, new Int16Array(40).fill(1), 0);
    expect(chunks.length).toBe(Math.ceil(60 * 16000 / 4096));
    expect(chunks.reduce((n, c) => n + c.length, 0)).toBe(60 * 16000);
    const snapshot = chunks.slice();
    const sealed = chunks.length;
    const lastLength = chunks[sealed - 1].length;
    appendPcmChunks(chunks, new Int16Array([2, 3]), sealed);
    expect(chunks.length).toBe(sealed + 1);
    expect(snapshot[sealed - 1].length).toBe(lastLength);
    expect([...chunks[sealed]]).toEqual([2, 3]);
  });
  it.each([44100, 48000])('does not accumulate per-quantum rounding loss at %i Hz', rate => {
    const convert = pcmResampler(rate);
    let length = 0;
    const seconds = 30 * 60;
    let maximumError = 0;
    for (let offset = 0; offset < rate * seconds; offset += 128) {
      const block = new Float32Array(Math.min(128, rate * seconds - offset)).fill(0.5);
      const output = convert(block);
      length += output.length;
      maximumError = Math.max(maximumError, Math.abs(output[0] - 16384));
    }
    expect(length).toBe(16000 * seconds);
    expect(maximumError).toBeLessThanOrEqual(1);
  }, 30_000);
  it('bounds samples and keeps fractional progress across arbitrarily split blocks', () => {
    const convert = pcmResampler(48000);
    expect(convert(new Float32Array([2, 2]))).toHaveLength(0);
    expect([...convert(new Float32Array([2, -2, -2, -2]))]).toEqual([32767, -32768]);
  });
  it('chooses the worklet and detaches its port during teardown', async () => {
    const node = { port: { onmessage: null as null | ((event: { data: Float32Array }) => void), close: vi.fn() }, disconnect: vi.fn() };
    vi.stubGlobal('AudioWorkletNode', function () { return node; });
    const ctx = { audioWorklet: { addModule: vi.fn() }, createScriptProcessor: vi.fn() };
    const consume = vi.fn();
    const capture = await createPcmCapture(ctx as unknown as AudioContext, consume);
    node.port.onmessage!({ data: new Float32Array([0.5]) });
    expect(consume).toHaveBeenCalledTimes(1);
    expect(ctx.createScriptProcessor).not.toHaveBeenCalled();
    capture.dispose();
    expect(node.port.onmessage).toBeNull();
    expect(node.port.close).toHaveBeenCalledOnce();
  });
  it('surfaces a failed worklet load rather than hiding a deployment error', async () => {
    vi.stubGlobal('AudioWorkletNode', vi.fn());
    const ctx = { audioWorklet: { addModule: vi.fn().mockRejectedValue(new Error('asset missing')) }, createScriptProcessor: vi.fn() };
    await expect(createPcmCapture(ctx as unknown as AudioContext, vi.fn())).rejects.toThrow('asset missing');
    expect(ctx.createScriptProcessor).not.toHaveBeenCalled();
  });
});
