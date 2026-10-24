/** Stateful box-filter resampling. Rounding each 128-frame render quantum
 * independently loses samples at 44.1/48kHz; fractional progress must survive
 * between blocks, but never between different capture sessions/devices.
 */
export function pcmResampler(inputRate: number, outputRate = 16_000) {
  if (!Number.isFinite(inputRate) || inputRate <= 0 || !Number.isFinite(outputRate) || outputRate <= 0) {
    throw new Error('Invalid audio sample rate');
  }
  const ratio = inputRate / outputRate;
  let weight = 0;
  let sum = 0;
  return (block: Float32Array): Int16Array => {
    const out = new Int16Array(Math.ceil((block.length + weight) / ratio));
    let count = 0;
    for (const sample of block) {
      let remaining = 1;
      while (remaining > 1e-9) {
        const take = Math.min(remaining, ratio - weight);
        sum += (Number.isFinite(sample) ? sample : 0) * take;
        weight += take;
        remaining -= take;
        if (weight >= ratio - 1e-9) {
          const value = Math.max(-1, Math.min(1, sum / ratio));
          out[count++] = Math.round(value * (value < 0 ? 32768 : 32767));
          weight = 0; sum = 0;
        }
      }
    }
    return out.slice(0, count);
  };
}

/** Pack tiny render quanta without retaining hundreds of thousands of array
 * objects during a consultation. A flush snapshot seals its chunks: extending
 * one after it was handed to storage would lose the extension on successful
 * upload. Existing views never change, and only an unsealed tail is extended.
 */
export function appendPcmChunks(chunks: Int16Array[], samples: Int16Array, sealedCount: number) {
  let offset = 0;
  while (offset < samples.length) {
    const last = chunks[chunks.length - 1];
    const capacity = last ? last.buffer.byteLength / 2 - last.byteOffset / 2 : 0;
    if (last && chunks.length > sealedCount && last.length < capacity) {
      const take = Math.min(capacity - last.length, samples.length - offset);
      const extended = new Int16Array(last.buffer, last.byteOffset, last.length + take);
      extended.set(samples.subarray(offset, offset + take), last.length);
      chunks[chunks.length - 1] = extended;
      offset += take;
    } else {
      const take = Math.min(4096, samples.length - offset);
      const buffer = new Int16Array(4096);
      buffer.set(samples.subarray(offset, offset + take));
      chunks.push(buffer.subarray(0, take));
      offset += take;
    }
  }
}

export async function createPcmCapture(ctx: AudioContext, consume: (block: Float32Array) => void) {
  if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
    await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}audio/pcm-capture.worklet.js`);
    const node = new AudioWorkletNode(ctx, 'gptdoc-pcm-capture', { channelCount: 1, channelCountMode: 'explicit' });
    node.port.onmessage = event => {
      if (event.data instanceof Float32Array && event.data.length) consume(event.data);
    };
    return { node, dispose: () => { node.port.onmessage = null; node.port.close(); node.disconnect(); } };
  }
  // Compatibility path only for engines without AudioWorklet support. An
  // available worklet that fails to load is an error, not a silent downgrade.
  const node = ctx.createScriptProcessor(4096, 1, 1);
  node.onaudioprocess = event => consume(new Float32Array(event.inputBuffer.getChannelData(0)));
  return { node, dispose: () => { node.onaudioprocess = null; node.disconnect(); } };
}
