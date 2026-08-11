import { useState, useCallback, useRef, useEffect } from 'react';
import { transcribeAudio } from '@/lib/api/client';
import {
  BYTES_PER_SECOND,
  downsampleToInt16,
  durationSeconds,
  encodeWav,
  segmentForTranscription,
} from '@/lib/audio';


interface SpeechRecognitionEvent extends Event {
  results: SpeechRecognitionResultList;
  resultIndex: number;
}

interface SpeechRecognitionResultList {
  length: number;
  item(index: number): SpeechRecognitionResult;
  [index: number]: SpeechRecognitionResult;
}

interface SpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  item(index: number): SpeechRecognitionAlternative;
  [index: number]: SpeechRecognitionAlternative;
}

interface SpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface SpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: Event & { error: string }) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
}

declare global {
  interface Window {
    SpeechRecognition: new () => SpeechRecognition;
    webkitSpeechRecognition: new () => SpeechRecognition;
  }
}

export type DictationMode = 'browser' | 'server';

/**
 * Server-side transcription rejects bodies over 24 MB. At 16 kHz mono that is
 * about 12 minutes, so segments are cut well short of it — the limit applies to
 * the encoded request, and leaving headroom is cheaper than discovering the
 * ceiling mid-consultation.
 */
const MAX_SEGMENT_SECONDS = 8 * 60;

/**
 * Above this, retaining the recording is refused rather than attempted. The
 * patient-documents bucket sets no explicit size limit, so it inherits the
 * platform default of 50 MB; this sits under that with room for the WAV header
 * and encoding slack. At 16 kHz mono it is roughly 24 minutes.
 *
 * Refusing up front beats a failed upload at the end of a long visit, and the
 * transcript is unaffected either way — only the audio is dropped.
 */
const MAX_RETAINED_BYTES = 45 * 1024 * 1024;

export interface CapturedAudio {
  blob: Blob;
  durationSeconds: number;
}

export interface VoiceDictationOptions {
  /**
   * Keep the recording after dictation ends so it can be saved with the note.
   *
   * Off by default. The chat box, the vitals form and the note editor all use
   * this hook for short field dictation, where buffering audio would cost
   * memory and open a second microphone stream for something none of them
   * offer to save. Only the ambient scribe turns it on.
   *
   * Ignored on the server-transcription path, which has to record regardless —
   * there the recording is the input.
   */
  retainAudio?: boolean;

  /**
   * The patient the dictation is about, when the caller knows.
   *
   * Sending audio for transcription is a disclosure of PHI to a third-party
   * processor, and the server records one before the audio leaves. Passing the
   * patient here is what lets that record name them; without it the disclosure
   * is still logged, but against nobody, which is a much weaker answer to
   * "what left the platform about this patient". Optional because the chat box
   * and the vitals form genuinely have no patient in scope.
   */
  patientId?: string | null;
}

export function useVoiceDictation({
  retainAudio = false,
  patientId = null,
}: VoiceDictationOptions = {}) {
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [browserSupported, setBrowserSupported] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [audio, setAudio] = useState<CapturedAudio | null>(null);
  const [audioTooLarge, setAudioTooLarge] = useState(false);
  const recognitionRef = useRef<SpeechRecognition | null>(null);

  // Capture runs on every path, not just the server fallback. Browser
  // recognition consumes the microphone without ever handing back audio, so
  // retaining a recording means running our own capture graph alongside it.
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const nodeRef = useRef<ScriptProcessorNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const pcmRef = useRef<Int16Array[]>([]);
  const captureFailedRef = useRef(false);
  // isListening only becomes true once recognition reports it, which is after
  // the microphone prompt resolves. Without this, a second click during that
  // window opens a second capture graph and orphans the first stream.
  const startingRef = useRef(false);

  useEffect(() => {
    const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
    setBrowserSupported(!!SpeechRecognitionAPI);

    if (SpeechRecognitionAPI) {
      recognitionRef.current = new SpeechRecognitionAPI();
      recognitionRef.current.continuous = true;
      recognitionRef.current.interimResults = true;
      recognitionRef.current.lang = 'en-US';

      recognitionRef.current.onresult = (event: SpeechRecognitionEvent) => {
        let interim = '';
        let final = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (result.isFinal) {
            final += result[0].transcript;
          } else {
            interim += result[0].transcript;
          }
        }

        if (final) {
          setTranscript(prev => prev + final);
        }
        setInterimTranscript(interim);
      };

      recognitionRef.current.onerror = (event) => {
        console.error('Speech recognition error:', event.error);
        setError(
          event.error === 'not-allowed'
            ? 'Microphone access is blocked. Allow it in your browser settings to dictate.'
            : `Speech recognition error: ${event.error}`,
        );
        setIsListening(false);
      };

      recognitionRef.current.onend = () => {
        setIsListening(false);
        setInterimTranscript('');
      };

      recognitionRef.current.onstart = () => {
        setIsListening(true);
        setError(null);
      };
    }

    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.abort();
      }
    };
  }, []);

  // Browsers without SpeechRecognition (Firefox, iOS Safari) record audio and
  // have it transcribed server-side instead of losing dictation entirely.
  const mode: DictationMode = browserSupported ? 'browser' : 'server';

  const cleanupRecorder = useCallback(() => {
    nodeRef.current?.disconnect();
    sourceRef.current?.disconnect();
    streamRef.current?.getTracks().forEach(t => t.stop());
    ctxRef.current?.close().catch(() => undefined);
    nodeRef.current = null;
    sourceRef.current = null;
    streamRef.current = null;
    ctxRef.current = null;
  }, []);

  /**
   * Opens the capture graph. Resolves false when the microphone is unavailable
   * so the caller can decide whether that is fatal: on the server path it is,
   * on the browser path recognition can still run and only the recording is
   * lost.
   */
  const startCapture = useCallback(async (): Promise<boolean> => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      sourceRef.current = source;
      const node = ctx.createScriptProcessor(4096, 1, 1);
      nodeRef.current = node;
      pcmRef.current = [];
      const inputRate = ctx.sampleRate;
      node.onaudioprocess = (e) => {
        // Copied because the event's buffer is reused between callbacks.
        const block = new Float32Array(e.inputBuffer.getChannelData(0));
        pcmRef.current.push(downsampleToInt16(block, inputRate));
      };
      source.connect(node);
      // ScriptProcessorNode only pulls audio while connected to a destination.
      // A zero gain keeps the clinician's own voice from being played back
      // through the speakers, which would otherwise feed back into the mic.
      const sink = ctx.createGain();
      sink.gain.value = 0;
      node.connect(sink);
      sink.connect(ctx.destination);
      return true;
    } catch {
      cleanupRecorder();
      return false;
    }
  }, [cleanupRecorder]);

  /** Finalises the capture graph and returns the recording, if any. */
  const finishCapture = useCallback((): CapturedAudio | null => {
    const chunks = pcmRef.current;
    cleanupRecorder();
    if (chunks.length === 0) return null;

    const seconds = durationSeconds(chunks);
    const bytes = chunks.reduce((n, c) => n + c.length * 2, 0);
    if (bytes > MAX_RETAINED_BYTES) {
      setAudioTooLarge(true);
      return null;
    }
    setAudioTooLarge(false);
    return { blob: encodeWav(chunks), durationSeconds: seconds };
  }, [cleanupRecorder]);

  /**
   * Sends captured audio for transcription, in segments when the recording is
   * long enough to exceed the request limit. Text is appended in order; a
   * failed segment aborts the rest rather than silently stitching a transcript
   * with a hole in it.
   */
  const transcribeCaptured = useCallback(async (chunks: Int16Array[]) => {
    const totalBytes = chunks.reduce((n, c) => n + c.length * 2, 0);
    if (totalBytes < 2048) {
      setError('That recording was empty — please try again.');
      return;
    }

    const segments = segmentForTranscription(chunks, MAX_SEGMENT_SECONDS);
    setIsTranscribing(true);
    try {
      const pieces: string[] = [];

      for (let i = 0; i < segments.length; i++) {
        const { data, error } = await transcribeAudio(
          segments[i],
          `recording-${i + 1}.wav`,
          patientId,
        );
        // Transcription requires a real user — it records a PHI disclosure
        // against them before the audio leaves. transcribeAudio already tries
        // a token refresh once, so a 401 here means the session is genuinely
        // gone, and saying so beats reporting it as a transcription failure.
        if (error?.status === 401) {
          setError('Your session has expired. Sign in again to transcribe this recording.');
          return;
        }
        if (error) {
          throw new Error(
            segments.length > 1
              ? `${error.message} (part ${i + 1} of ${segments.length})`
              : error.message,
          );
        }
        if (data?.text) pieces.push(data.text);
      }

      const text = pieces.join(' ').trim();
      if (text) setTranscript(prev => (prev ? prev + ' ' : '') + text);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Transcription failed');
    } finally {
      setIsTranscribing(false);
    }
    // patientId is a real dependency: an empty array would freeze the value
    // from the first render, and on a note view that is null before the note
    // loads — so every transcription would be logged against no patient.
  }, [patientId]);

  // The server path must record — the recording is what gets transcribed. The
  // browser path records only when the caller wants to keep it.
  const capturing = mode === 'server' || retainAudio;

  const startListening = useCallback(async () => {
    if (isListening || startingRef.current) return;
    startingRef.current = true;
    setError(null);
    setAudioTooLarge(false);

    try {
      const captured = capturing ? await startCapture() : false;
      captureFailedRef.current = capturing && !captured;

      if (mode === 'server') {
        if (!captured) {
          setError('Microphone access is needed to record. Allow it and try again.');
          return;
        }
        setIsListening(true);
        return;
      }

      if (!recognitionRef.current) return;
      try {
        recognitionRef.current.start();
      } catch (e) {
        console.error('Failed to start speech recognition:', e);
        setError('Failed to start voice recognition');
        cleanupRecorder();
      }
    } finally {
      startingRef.current = false;
    }
  }, [capturing, cleanupRecorder, isListening, mode, startCapture]);

  const stopListening = useCallback(() => {
    if (!isListening) return;

    if (mode === 'server') {
      const chunks = pcmRef.current;
      const recording = finishCapture();
      if (recording && retainAudio) setAudio(recording);
      setIsListening(false);
      void transcribeCaptured(chunks);
      pcmRef.current = [];
      return;
    }

    // Recognition's onend clears isListening; capture is torn down here so the
    // recording is available as soon as the button is released.
    recognitionRef.current?.stop();
    if (capturing && !captureFailedRef.current) {
      const recording = finishCapture();
      if (recording) setAudio(recording);
    }
    pcmRef.current = [];
  }, [capturing, finishCapture, isListening, mode, retainAudio, transcribeCaptured]);

  /**
   * Recognition can end on its own — a mic error, or the browser's own silence
   * timeout — without stopListening ever running. Capture would otherwise keep
   * the microphone open indefinitely, so it is torn down whenever listening
   * stops with a stream still live. stopListening's own path has already
   * cleared streamRef by this point, so this does not double-fire.
   */
  useEffect(() => {
    if (isListening || !streamRef.current) return;
    const recording = finishCapture();
    if (recording && retainAudio) setAudio(recording);
    pcmRef.current = [];
  }, [finishCapture, isListening, retainAudio]);

  useEffect(() => cleanupRecorder, [cleanupRecorder]);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      void startListening();
    }
  }, [isListening, startListening, stopListening]);

  const clearTranscript = useCallback(() => {
    setTranscript('');
    setInterimTranscript('');
  }, []);

  const clearAudio = useCallback(() => {
    setAudio(null);
    setAudioTooLarge(false);
  }, []);

  const getFullTranscript = useCallback(() => {
    return transcript + interimTranscript;
  }, [transcript, interimTranscript]);

  return {
    isListening,
    transcript,
    interimTranscript,
    fullTranscript: getFullTranscript(),
    error,
    // Dictation is now available everywhere: browser recognition where it
    // exists, server transcription everywhere else.
    isSupported: true,
    browserSupported,
    mode,
    isTranscribing,
    /** The last completed recording, retained so it can be saved with the note. */
    audio,
    /** True when a recording was discarded for exceeding the retention limit. */
    audioTooLarge,
    /** Roughly how many minutes of audio can still be retained, for UI hints. */
    maxRetainedMinutes: Math.floor(MAX_RETAINED_BYTES / BYTES_PER_SECOND / 60),
    startListening,
    stopListening,
    toggleListening,
    clearTranscript,
    clearAudio,
  };
}
