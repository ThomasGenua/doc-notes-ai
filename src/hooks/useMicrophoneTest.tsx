import { useCallback, useEffect, useRef, useState } from 'react';
import {
  classifyCaptureFailure,
  constraintsFor,
  describeCaptureFailure,
  type CaptureFailure,
} from '@/lib/audioDevices';
import { useUiTranslation } from './useUiTranslation';

/**
 * A local check that a microphone is producing sound.
 *
 * Deliberately not part of the scribe's capture path. It opens its own stream,
 * measures the level in the browser, and throws the audio away — nothing is
 * uploaded, nothing is transcribed, no encounter_recordings row is opened, and
 * no PHI disclosure is recorded, because none is made. A clinician checking
 * their headset before a visit should not be sending audio to a model to find
 * out whether the headset works.
 *
 * What it proves is narrow, and the UI says so: that samples are arriving and
 * are not silence. It says nothing about whether the transcript will be any
 * good — that depends on the room, the accent, the vocabulary and the model,
 * none of which a level meter can see.
 */

/** RMS below this is indistinguishable from a muted or dead input. */
const SILENCE_RMS = 0.005;

/** How long silence must persist before it is worth mentioning. */
const SILENCE_GRACE_MS = 3_000;

export interface MicrophoneTest {
  testing: boolean;
  /** Current input level, 0..1, suitable for a meter. */
  level: number;
  /** Loudest level seen during this test, so a brief "hello" still registers. */
  peak: number;
  /** Set once the input has been silent long enough to be worth reporting. */
  noInputDetected: boolean;
  error: string | null;
  failure: CaptureFailure | null;
  start: () => Promise<void>;
  stop: () => void;
}

export function useMicrophoneTest(deviceId: string | null): MicrophoneTest {
  const translate = useUiTranslation();
  const [testing, setTesting] = useState(false);
  const [level, setLevel] = useState(0);
  const [peak, setPeak] = useState(0);
  const [noInputDetected, setNoInput] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<CaptureFailure | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const frameRef = useRef<number | null>(null);
  /**
   * Rejects a getUserMedia promise that resolves after Stop. Without it, a
   * permission prompt left sitting open would hand back a live microphone
   * after the clinician had closed the panel, and nothing would release it.
   */
  const runRef = useRef(0);
  /** True while a getUserMedia prompt from this hook is still unanswered. */
  const pendingRef = useRef(false);

  const release = useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void ctxRef.current?.close().catch(() => undefined);
    ctxRef.current = null;
  }, []);

  const stop = useCallback(() => {
    runRef.current += 1;
    pendingRef.current = false;
    release();
    setTesting(false);
    setLevel(0);
  }, [release]);

  const start = useCallback(async () => {
    // Already testing, or a permission prompt from a previous press is still
    // open. Without the second half, pressing Test twice while the prompt sits
    // there opens two streams; the generation counter would release the first,
    // but only after the browser had already lit the recording indicator for it.
    if (streamRef.current || pendingRef.current) return;
    pendingRef.current = true;
    const run = ++runRef.current;
    setError(null);
    setFailure(null);
    setNoInput(false);
    setPeak(0);
    setLevel(0);

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraintsFor(deviceId));
    } catch (e) {
      const classified = classifyCaptureFailure(e);
      setFailure(classified);
      setError(describeCaptureFailure(classified));
      return;
    } finally {
      pendingRef.current = false;
    }

    // Stopped, or restarted on another device, while permission was pending.
    if (run !== runRef.current) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    streamRef.current = stream;
    const ctx = new AudioContext();
    ctxRef.current = ctx;
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    // Deliberately NOT connected to ctx.destination: routing the microphone to
    // the speakers would feed back through it.

    const samples = new Float32Array(analyser.fftSize);
    const startedAt = performance.now();
    let loudest = 0;

    const tick = () => {
      if (run !== runRef.current) return;
      analyser.getFloatTimeDomainData(samples);

      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      const rms = Math.sqrt(sum / samples.length);

      setLevel(rms);
      if (rms > loudest) {
        loudest = rms;
        setPeak(rms);
      }
      // Reported only after a grace period, and only if nothing has ever been
      // heard — a pause for breath is not a broken microphone.
      setNoInput(loudest < SILENCE_RMS && performance.now() - startedAt > SILENCE_GRACE_MS);

      frameRef.current = requestAnimationFrame(tick);
    };

    setTesting(true);
    frameRef.current = requestAnimationFrame(tick);
  }, [deviceId]);

  // The microphone must not outlive the screen. Without this, closing the
  // settings panel mid-test leaves the browser's recording indicator on.
  useEffect(() => () => {
    runRef.current += 1;
    release();
  }, [release]);

  return { testing, level, peak, noInputDetected, error: error === null ? null : translate(error), failure, start, stop };
}
