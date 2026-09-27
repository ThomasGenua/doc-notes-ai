/* global AudioWorkletProcessor, registerProcessor */
// Send every render quantum, including short final blocks, rather than holding
// a multi-second tail on the audio thread. No audio is played to the output.
class PcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const mono = inputs[0]?.[0];
    if (mono?.length) {
      const copy = mono.slice();
      this.port.postMessage(copy, [copy.buffer]);
    }
    return true;
  }
}
registerProcessor('gptdoc-pcm-capture', PcmCaptureProcessor);
