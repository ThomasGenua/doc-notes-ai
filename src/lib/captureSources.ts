export type CaptureMode = 'microphone' | 'telehealth';
export interface CaptureSources {
  microphone: MediaStream;
  call: MediaStream | null;
  stop(): void;
}
export interface CaptureLevels { microphone: number; call: number }

/** Whether this browser can be asked for a call's audio at all. A phone's cannot. */
export function callAudioAvailable(media: MediaDevices | undefined = globalThis.navigator?.mediaDevices): boolean {
  return typeof media?.getDisplayMedia === 'function';
}

/** Permission prompts are initiated only by a deliberate Record/Resume click. */
export async function acquireCaptureSources(
  mode: CaptureMode,
  constraints: MediaStreamConstraints,
  media = navigator.mediaDevices,
): Promise<CaptureSources> {
  let call: MediaStream | null = null;
  let microphone: MediaStream | null = null;
  const stop = () => {
    for (const stream of [microphone, call]) stream?.getTracks().forEach(track => {
      track.onended = null;
      track.onmute = null;
      track.stop();
    });
  };
  try {
    if (mode === 'telehealth') {
      if (!media?.getDisplayMedia) throw new Error('Call-audio capture is unavailable here. Use a supported desktop browser or the desktop app.');
      // Browsers require a video track for the picker. No video frames are read,
      // encoded, saved or uploaded: only the returned audio enters our graph.
      call = await media.getDisplayMedia({
        video: true, audio: true,
        // Chromium hints; unsupported hints are ignored, never assumed honoured.
        preferCurrentTab: false, selfBrowserSurface: 'exclude', systemAudio: 'include',
      } as DisplayMediaStreamOptions);
      const audio = call.getAudioTracks();
      if (!audio.length || audio.some(track => track.readyState === 'ended')) {
        throw new Error('No live call audio was shared. Select the call tab and enable Share audio, or check system-audio permission in the desktop app.');
      }
    }
    microphone = await media.getUserMedia(constraints);
    if (call?.getAudioTracks().some(track => track.readyState === 'ended')) {
      throw new Error('Call sharing stopped during microphone setup. Start again and share the call audio.');
    }
    return { microphone, call, stop };
  } catch (error) {
    stop();
    throw error;
  }
}

/** Two independent meters; neither source is ever played back to the speakers. */
export function connectTelehealthAudio(
  context: AudioContext,
  sources: CaptureSources,
  destination: AudioNode,
  onLevels: (levels: CaptureLevels) => void,
): () => void {
  const nodes: AudioNode[] = [];
  const meters = [sources.microphone, sources.call].map(stream => {
    if (!stream) return null;
    // Explicit audio-only stream prevents a future recorder from accidentally
    // inheriting the display track.
    const source = context.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
    const meter = context.createAnalyser();
    meter.fftSize = 256;
    const gain = context.createGain();
    gain.gain.value = 0.5;
    source.connect(meter);
    meter.connect(gain);
    gain.connect(destination);
    nodes.push(source, meter, gain);
    return meter;
  });
  const samples = new Float32Array(256);
  const level = (meter: AnalyserNode | null) => {
    if (!meter) return 0;
    meter.getFloatTimeDomainData(samples);
    return Math.min(1, Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length) * 4);
  };
  const timer = setInterval(() => onLevels({ microphone: level(meters[0]), call: level(meters[1]) }), 250);
  return () => { clearInterval(timer); nodes.forEach(node => node.disconnect()); };
}
