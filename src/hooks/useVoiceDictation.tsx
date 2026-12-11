import { useState, useCallback, useRef, useEffect } from 'react';
import { FLUSH_SECONDS, pendingSeconds, shouldFlush } from '@/lib/recordingRecovery';
import { transcribeAudio } from '@/lib/api/client';
import type { ConsentPurpose } from '@/lib/aiConsent';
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

  /**
   * Which transcript is the real one.
   *
   * 'server' (the default) always records and always transcribes server-side.
   * Browser recognition, where it exists, still runs — but only to show words
   * appearing as they are spoken. Its output is a preview and is discarded when
   * the server transcript arrives.
   *
   * This used to be decided by the browser: Chrome and Edge used their built-in
   * SpeechRecognition, Firefox and iOS Safari fell back to the server. That is
   * a consumer dictation engine with no clinical vocabulary, so the accuracy of
   * a clinical note — drug names, doses, laterality — depended on which browser
   * the clinician happened to open, and nothing anywhere said so. Server
   * transcription also takes a vocabulary hint built from the patient's own
   * chart, which the browser API has no equivalent for.
   *
   * 'browser' opts out, for dictation into a short field where a round trip is
   * not worth it and the text is read back immediately anyway. It is a
   * deliberate choice per call site, not a property of the browser.
   */
  authoritative?: 'server' | 'browser';

  /**
   * The language being spoken, when the clinician has said what it is.
   *
   * Null — the default — leaves the model to detect it, which is what happened
   * before this existed. Declaring it matters most for the languages that are
   * easily confused with a neighbour, and for code-switching consultations
   * where a detector settles on whichever language the first sentence was in
   * and then transcribes the rest through it.
   */
  language?: string | null;

  /**
   * The clinician has recorded the patient's consent for this recording to
   * be sent to the AI transcription processor. Required by the server; the
   * hook just forwards it. The scribe checkbox is what sets it.
   */
  aiConsent?: boolean;
  consentPurpose?: ConsentPurpose;

  /**
   * Recording lifecycle, reported as it happens.
   *
   * The hook stays ignorant of what the caller does with these — the scribe
   * feeds them to the pilot metrics, a future caller might not — so the
   * vocabulary here is the hook's own, not the metrics schema's.
   */
  /**
   * Writes captured audio somewhere durable while the encounter is still
   * running, and reports whether it landed.
   *
   * Called with only the samples captured since the last successful call, so a
   * flush uploads one segment rather than the whole recording again. Returning
   * false leaves those samples pending, and the next flush carries them —
   * losing a segment to a transient upload failure would be the one loss this
   * exists to prevent.
   */
  onFlushSegment?: (chunks: Int16Array[], durationSeconds: number) => Promise<boolean>;

  onLifecycle?: (
    event:
      | 'recording_started'
      | 'recording_failed'
      | 'transcription_failed'
      | 'transcription_recovered',
    reason?: 'mic_permission_denied' | 'other',
  ) => void;
}

export function useVoiceDictation({
  retainAudio = false,
  onFlushSegment,
  patientId = null,
  authoritative = 'server',
  language = null,
  aiConsent = false,
  consentPurpose = 'recording',
  onLifecycle,
}: VoiceDictationOptions = {}) {
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [browserSupported, setBrowserSupported] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [audio, setAudio] = useState<CapturedAudio | null>(null);
  const [audioTooLarge, setAudioTooLarge] = useState(false);
  /**
   * The recording whose transcription failed, kept so it can be sent again.
   *
   * Before this existed, a failed transcription was the end of the encounter:
   * the captured samples were a local variable inside the stop handler, so the
   * moment the upload threw they were unreachable and the clinician's only
   * option was to record the visit a second time — which, for a consultation
   * that has already happened, means it is simply gone. A dropped connection
   * is the ordinary case here, not the exotic one, so the audio outlives the
   * attempt and `retryTranscription` sends the same samples again.
   *
   * A ref, not state: the samples are large (~38 MB for twenty minutes) and
   * nothing renders them. Only `canRetryTranscription` needs to reach the UI.
   */
  const failedChunksRef = useRef<Int16Array[] | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const recognitionRef = useRef<SpeechRecognition | null>(null);

  /**
   * Browser recognition's output while it is only a preview.
   *
   * Kept apart from `transcript` so the authoritative server text can replace
   * it wholesale. Merging the two would be worse than either alone: the same
   * sentence would appear twice, once as the browser heard it and once as the
   * server did, and the clinician would have to reconcile them.
   */
  const [preview, setPreview] = useState('');

  /**
   * True while recognition is running purely for display.
   *
   * A ref because the recognition event handlers are installed once on mount
   * and would otherwise close over the value from the first render. They have
   * to consult it on every event: in preview mode recognition ending must not
   * end the recording, and a recognition error must not surface as a dictation
   * failure when the recording is still running fine.
   */
  const previewOnlyRef = useRef(false);
  /** Lets the preview restart itself without re-reading stale state. */
  const listeningRef = useRef(false);

  // Capture runs on every path, not just the server fallback. Browser
  // recognition consumes the microphone without ever handing back audio, so
  // retaining a recording means running our own capture graph alongside it.
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const nodeRef = useRef<ScriptProcessorNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const pcmRef = useRef<Int16Array[]>([]);
  const captureFailedRef = useRef(false);
  /** How many captured chunks have already been written durably. */
  const flushedRef = useRef(0);
  /** Guards against a second flush starting while one is still uploading. */
  const flushingRef = useRef(false);
  const [flushFailed, setFlushFailed] = useState(false);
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
          // In preview mode this text is thrown away when the server transcript
          // lands, so it must not reach `transcript`.
          if (previewOnlyRef.current) setPreview(prev => prev + final);
          else setTranscript(prev => prev + final);
        }
        setInterimTranscript(interim);
      };

      recognitionRef.current.onerror = (event) => {
        console.error('Speech recognition error:', event.error);
        // A preview failure is not a dictation failure — the recording is still
        // running and will still be transcribed. Saying "voice recognition
        // error" here would tell the clinician their consultation was not being
        // captured when it was.
        if (previewOnlyRef.current) return;

        setError(
          event.error === 'not-allowed'
            ? 'Microphone access is blocked. Allow it in your browser settings to dictate.'
            : `Speech recognition error: ${event.error}`,
        );
        setIsListening(false);
      };

      recognitionRef.current.onend = () => {
        setInterimTranscript('');
        if (!previewOnlyRef.current) {
          setIsListening(false);
          return;
        }

        // Browsers stop recognition on their own after a stretch of silence.
        // In preview mode that must not stop the recording — and without a
        // restart the words would simply stop appearing mid-consultation,
        // which reads exactly like the recording having failed.
        if (listeningRef.current) {
          try {
            recognitionRef.current?.start();
          } catch {
            /* Already starting, or unavailable. The recording is unaffected. */
          }
        }
      };

      recognitionRef.current.onstart = () => {
        if (previewOnlyRef.current) return;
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

  // Which transcript is authoritative. Server unless a call site opted out, and
  // server regardless on browsers with no SpeechRecognition at all.
  const mode: DictationMode = authoritative === 'server' || !browserSupported ? 'server' : 'browser';

  // Recognition runs alongside the recording purely to show words as they are
  // spoken. Without it a server-transcribed consultation shows nothing at all
  // until the clinician stops talking.
  const livePreview = browserSupported && mode === 'server';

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
      flushedRef.current = 0;
      setFlushFailed(false);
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

  /** Holds a failed recording's samples so the upload can be attempted again. */
  const keepForRetry = useCallback((chunks: Int16Array[]) => {
    failedChunksRef.current = chunks;
    setCanRetry(true);
  }, []);

  /** Releases a retained recording once it is transcribed or abandoned. */
  const discardRetry = useCallback(() => {
    failedChunksRef.current = null;
    setCanRetry(false);
  }, []);

  /**
   * Writes whatever has been captured since the last successful write.
   *
   * Samples stay in `pcmRef` either way — that is what transcription reads at
   * the end. `flushedRef` only marks how much of it is also durable, so a
   * failed upload costs nothing but a retry on the next tick.
   */
  const flushPending = useCallback(async (stopping = false) => {
    if (!onFlushSegment || flushingRef.current) return;
    const pending = pcmRef.current.slice(flushedRef.current);
    if (!shouldFlush(pending, stopping)) return;

    flushingRef.current = true;
    const upTo = pcmRef.current.length;
    try {
      const ok = await onFlushSegment(pending, pendingSeconds(pending));
      if (ok) {
        flushedRef.current = upTo;
        setFlushFailed(false);
      } else {
        setFlushFailed(true);
      }
    } finally {
      flushingRef.current = false;
    }
  }, [onFlushSegment]);

  /**
   * The flush loop, alive only while recording.
   *
   * An interval rather than a check inside `onaudioprocess`: that callback runs
   * on every audio buffer and must not wait on the network.
   */
  useEffect(() => {
    if (!isListening || !onFlushSegment) return;
    const timer = setInterval(() => { void flushPending(); }, FLUSH_SECONDS * 1000);
    return () => clearInterval(timer);
  }, [flushPending, isListening, onFlushSegment]);

  /**
   * Sends captured audio for transcription, in segments when the recording is
   * long enough to exceed the request limit. Text is appended in order; a
   * failed segment aborts the rest rather than silently stitching a transcript
   * with a hole in it.
   */
  const transcribeCaptured = useCallback(async (chunks: Int16Array[], isRetry = false) => {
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
          language,
          aiConsent,
          true,
          consentPurpose,
        );
        // Transcription requires a real user — it records a PHI disclosure
        // against them before the audio leaves. transcribeAudio already tries
        // a token refresh once, so a 401 here means the session is genuinely
        // gone, and saying so beats reporting it as a transcription failure.
        if (error?.status === 401) {
          setError('Your session has expired. Sign in again, then retry this recording.');
          // The audio is kept: signing back in and pressing retry is the whole
          // recovery, and it only works if the samples survived the refusal.
          keepForRetry(chunks);
          // Still a failed transcription session from the pilot's point of
          // view: the encounter was recorded and no transcript came back.
          onLifecycle?.('transcription_failed');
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
      if (text) {
        setTranscript(prev => (prev ? prev + ' ' : '') + text);
        // The preview described the same speech, less accurately. Keeping it
        // would duplicate the whole segment.
        setPreview('');
      }
      // Transcribed, so there is nothing left to recover. Dropping the samples
      // here also keeps a long encounter from sitting in memory after it has
      // already produced its text.
      discardRetry();
      // Recorded distinctly from the failure it follows. Without the pair, a
      // rescued encounter and a lost one look identical in the pilot data, and
      // whether retaining the audio actually saves consultations is precisely
      // what the pilot needs to find out.
      if (isRetry) onLifecycle?.('transcription_recovered');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Transcription failed');
      keepForRetry(chunks);
      onLifecycle?.('transcription_failed');
    } finally {
      setIsTranscribing(false);
    }
    // patientId is a real dependency: an empty array would freeze the value
    // from the first render, and on a note view that is null before the note
    // loads — so every transcription would be logged against no patient. The
    // same applies to language: frozen at first render it would keep sending
    // whatever was selected when the screen opened.
  }, [patientId, language, aiConsent, consentPurpose, onLifecycle, keepForRetry, discardRetry]);

  /**
   * Sends a failed recording again, without re-recording the encounter.
   *
   * The retained samples are handed over rather than consumed, so a retry that
   * fails in turn leaves the audio exactly where it was and the clinician can
   * try once more when the connection comes back.
   */
  const retryTranscription = useCallback(() => {
    const chunks = failedChunksRef.current;
    if (!chunks || isTranscribing) return;
    setError(null);
    void transcribeCaptured(chunks, true);
  }, [isTranscribing, transcribeCaptured]);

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
          onLifecycle?.('recording_failed', 'mic_permission_denied');
          return;
        }
        setPreview('');
        setIsListening(true);
        onLifecycle?.('recording_started');
        listeningRef.current = true;

        if (livePreview && recognitionRef.current) {
          previewOnlyRef.current = true;
          try {
            recognitionRef.current.start();
          } catch {
            // The preview is optional. The recording — which is what actually
            // becomes the transcript — has already started.
          }
        }
        return;
      }

      previewOnlyRef.current = false;
      if (!recognitionRef.current) return;
      try {
        recognitionRef.current.start();
        listeningRef.current = true;
      } catch (e) {
        console.error('Failed to start speech recognition:', e);
        setError('Failed to start voice recognition');
        cleanupRecorder();
      }
    } finally {
      startingRef.current = false;
    }
  }, [capturing, cleanupRecorder, isListening, livePreview, mode, onLifecycle, startCapture]);

  const stopListening = useCallback(() => {
    if (!isListening) return;

    if (mode === 'server') {
      // Cleared first so onend does not restart the preview we are stopping.
      listeningRef.current = false;
      if (previewOnlyRef.current) {
        recognitionRef.current?.stop();
        previewOnlyRef.current = false;
      }

      // The tail before anything else. Without it the closing minute of every
      // encounter — often the plan — is the one stretch that was never durable.
      void flushPending(true);
      const chunks = pcmRef.current;
      const recording = finishCapture();
      if (recording && retainAudio) setAudio(recording);
      setIsListening(false);
      void transcribeCaptured(chunks);
      pcmRef.current = [];
      return;
    }

    listeningRef.current = false;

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
    setPreview('');
  }, []);

  const clearAudio = useCallback(() => {
    setAudio(null);
    setAudioTooLarge(false);
  }, []);

  /**
   * Warns before the tab closes while audio exists only in memory.
   *
   * The three states below are the ones where leaving destroys a consultation
   * that has already happened: a recording still running, an upload still in
   * flight, and a recording held after a failed upload. Everything else this
   * hook produces is text already on screen, so closing the tab loses nothing
   * the clinician cannot see.
   *
   * Scoped to server mode for the same reason. Dictating into the chat box or
   * the vitals form puts words in a field as they are spoken; interrupting
   * that is an inconvenience, and a browser warning on it would be the kind of
   * nag people learn to dismiss without reading — which would then also get
   * dismissed on the one that matters.
   *
   * The listener is attached only while something is genuinely at risk, so a
   * clinician who has finished a note can close the tab without being asked.
   */
  const audioOnlyInMemory = mode === 'server' && (isListening || isTranscribing || canRetry);
  useEffect(() => {
    if (!audioOnlyInMemory) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Browsers show their own wording and ignore ours, but returnValue still
      // has to be set for the prompt to appear at all in some of them.
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [audioOnlyInMemory]);

  /**
   * Everything to show right now: the confirmed transcript, plus whatever the
   * preview has heard for the segment still being recorded.
   *
   * Callers that consume dictation as text (the chat box, the vitals form) read
   * this, so it has to include the preview or a browser-mode call site would
   * see nothing until the server replied. Callers that generate a clinical note
   * read `transcript` instead, which only ever holds authoritative text.
   */
  const getFullTranscript = useCallback(() => {
    return [transcript, preview + interimTranscript].filter(Boolean).join(' ');
  }, [transcript, preview, interimTranscript]);

  return {
    isListening,
    /** Authoritative text only. Empty until server transcription returns. */
    transcript,
    interimTranscript,
    /**
     * What browser recognition has heard for the segment being recorded, before
     * the server transcript replaces it. Display only — never save it, and
     * never generate a note from it.
     */
    previewTranscript: preview,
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
    /**
     * True when a recording is held after a failed transcription and can be
     * sent again. The encounter is only lost if this is ignored.
     */
    canRetryTranscription: canRetry,
    retryTranscription,
    discardFailedRecording: discardRetry,
    /** Roughly how many minutes of audio can still be retained, for UI hints. */
    maxRetainedMinutes: Math.floor(MAX_RETAINED_BYTES / BYTES_PER_SECOND / 60),
    /**
     * The last attempt to write audio durably did not land.
     *
     * Surfaced rather than retried in silence: the recording continues either
     * way, but a clinician relying on it surviving a crash should be told that
     * it currently would not.
     */
    flushFailed,
    startListening,
    stopListening,
    toggleListening,
    clearTranscript,
    clearAudio,
  };
}
