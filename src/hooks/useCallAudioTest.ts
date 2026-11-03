import { useCallback, useEffect, useRef, useState } from 'react';
import { acquireCaptureSources, connectTelehealthAudio, type CaptureLevels, type CaptureSources, type CaptureMode } from '@/lib/captureSources';
import { constraintsFor } from '@/lib/audioDevices';

/** Ephemeral meters only: no recorder, vault, transcript, playback or API. */
export function useCallAudioTest(deviceId: string | null, enabled: boolean, mode: CaptureMode = 'telehealth') {
  const [active, setActive] = useState(false), [pending, setPending] = useState(false);
  const [levels, setLevels] = useState<CaptureLevels>({ microphone: 0, call: 0 });
  const [heard, setHeard] = useState({ microphone: false, call: false });
  const [error, setError] = useState(false);
  const generation = useRef(0), asking = useRef(false);
  const activeDevice = useRef<string | null>(null);
  const release = useRef<() => void>(() => {});
  const stop = useCallback(() => {
    ++generation.current; release.current(); release.current = () => {};
    activeDevice.current = null;
    setActive(false); setPending(false); setLevels({ microphone: 0, call: 0 });
  }, []);
  const start = async () => {
    if (!enabled || asking.current || active) return;
    asking.current = true; const run = ++generation.current;
    setPending(true); setError(false); setHeard({ microphone: false, call: false });
    let sources: CaptureSources | undefined, context: AudioContext | undefined, disconnect: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => { clearTimeout(timer); disconnect?.(); sources?.stop(); void context?.close().catch(() => {}); };
    release.current = cleanup;
    try {
      sources = await acquireCaptureSources(mode, constraintsFor(deviceId));
      if (run !== generation.current) { cleanup(); return; }
      activeDevice.current = sources.microphone.getTracks()[0]?.getSettings?.().deviceId ?? null;
      context = new AudioContext();
      // A silent output keeps the graph running without speaker feedback.
      const silent = context.createGain(); silent.gain.value = 0; silent.connect(context.destination);
      disconnect = connectTelehealthAudio(context, sources, silent, value => {
        if (run !== generation.current) return;
        setLevels(value); setHeard(previous => ({ microphone: previous.microphone || value.microphone > 0.02, call: previous.call || value.call > 0.02 }));
      });
      const disconnectGraph = disconnect;
      disconnect = () => { disconnectGraph(); silent.disconnect(); };
      for (const stream of [sources.microphone, sources.call]) for (const track of stream?.getTracks() ?? []) {
        track.onended = () => { if (run === generation.current) { stop(); setError(true); } };
      }
      await context.resume();
      if (run !== generation.current) { cleanup(); return; }
      setActive(true); timer = setTimeout(stop, 30_000);
    } catch {
      cleanup(); if (run === generation.current) { stop(); setError(true); }
    } finally {
      asking.current = false;
      if (run === generation.current) setPending(false);
    }
  };
  useEffect(() => { if (!enabled) stop(); }, [enabled, stop]);
  useEffect(() => {
    const lock = () => stop(); window.addEventListener('gptdoc:desktop-lock', lock);
    const changed = () => {
      // A first permission grant can change the visible device list. It does
      // not invalidate a live stream. Only disappearance of its actual input
      // does; explicit picker/mode changes are handled by this effect itself.
      const selected = activeDevice.current, run = generation.current;
      if (!selected || !navigator.mediaDevices?.enumerateDevices) return;
      void navigator.mediaDevices.enumerateDevices().then(devices => {
        if (run === generation.current && !devices.some(device => device.kind === 'audioinput' && device.deviceId === selected)) {
          stop(); setHeard({ microphone: false, call: false }); setError(true);
        }
      }).catch(() => { /* Track termination still stops capture if enumeration is unavailable. */ });
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', changed);
    setHeard({ microphone: false, call: false }); setError(false);
    return () => { stop(); window.removeEventListener('gptdoc:desktop-lock', lock); navigator.mediaDevices?.removeEventListener?.('devicechange', changed); };
  }, [deviceId, mode, stop]);
  return { active, pending, levels, heard, error, start, stop };
}
