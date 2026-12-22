import { usePracticeJurisdiction } from './usePracticeJurisdiction';
import { useState, useCallback, useRef, useEffect } from 'react';
import { FLUSH_SECONDS } from '@/lib/recordingRecovery';
import { RecordingFlushQueue } from '@/lib/recordingFlushQueue';
import { acquireCaptureSources, connectTelehealthAudio, type CaptureMode, type CaptureSources, type CaptureLevels } from '@/lib/captureSources';
import { transcribeAudio } from '@/lib/api/client';
import { holdSessionActive } from '@/lib/sessionActivity';
import { useReloadBlocker } from './useReloadBlocker';
import {
  canFinish,
  isActiveEncounter,
  nextState,
  type InterruptionReason,
  type RecordingEvent,
  type RecordingState,
} from '@/lib/recordingState';
import { constraintsFor, previewMatchesCapture } from '@/lib/audioDevices';
import { appendPcmChunks, createPcmCapture, pcmResampler } from '@/lib/pcmCapture';
import {
  BYTES_PER_SECOND,
  durationSeconds,
  encodeWav,
  segmentForTranscription,
} from '@/lib/audio';
import { inEnglish } from '@/lib/uiMessages';
import { useUiTranslation } from './useUiTranslation';

/**
 * Errors are held in English and translated once, where the hook hands them
 * over. The callbacks that set them must not be rebuilt in the middle of a
 * recording because somebody changed the interface language. Written through
 * `ui` so uiMessageCoverage.test.ts holds each of them to the catalog.
 */
const ui = inEnglish;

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

/**
 * No audio buffer for this long means capture has actually stopped.
 *
 * This, rather than an enumeration of the ways a microphone can die, is the
 * detector that matters. onaudioprocess fires on a fixed cadence — every
 * 4096 samples, about 85 ms — for as long as the graph is alive, and a silent
 * room still delivers buffers of zeros. So "no buffers" and "no sound" are
 * different observations, and only the first one means the consultation has
 * stopped being recorded. It catches the causes we know about (unplugged
 * device, suspended context, a backgrounded tab whose graph was throttled to a
 * halt) and the ones we do not, without having to name them.
 *
 * Six seconds is roughly seventy missed buffers: far past scheduler jitter,
 * and short enough that a clinician notices before saying much.
 */
const CAPTURE_STALL_MS = 6_000;

/** How often the recorder checks that audio is still arriving. */
const WATCHDOG_MS = 1_000;

/**
 * Below this RMS the input is indistinguishable from a muted or dead
 * microphone.
 *
 * Deliberately reported as a *warning* and never as an interruption. A quiet
 * conversation, a patient who is hard to hear, a long pause while someone
 * undresses behind a curtain — all produce this, and none of them is a device
 * failure. The recording continues and nothing is thrown away.
 */
const LOW_INPUT_RMS = 0.004;

/** Silence is only worth mentioning once it has persisted this long. */
const LOW_INPUT_GRACE_MS = 12_000;

export interface CapturedAudio {
  /** Local identity only. A new capture can have the same duration as a previous one. */
  captureId?: string;
  blob: Blob;
  durationSeconds: number;
}

export interface VoiceDictationOptions {
  remoteMicrophone?:()=>Promise<CaptureSources>;
  captureMode?: CaptureMode;
  /**
   * Show words as they are spoken, using the browser's own speech service.
   *
   * OFF by default. SpeechRecognition is not local: Chrome streams the
   * microphone to Google's servers and Edge to Microsoft's, and the consent
   * the clinician records for this platform's AI processor does not cover that
   * disclosure. A caller turns it on only after telling the clinician plainly
   * where the audio goes, and only for the session they chose it for.
   */
  browserPreview?: boolean;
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

  /**
   * Which microphone to record from.
   *
   * Null — the default, and what every short-field dictation call site passes
   * by omitting it — asks for `{ audio: true }` exactly as before, leaving the
   * choice to the operating system. Naming a device pins it with an `exact`
   * constraint, so a device that has since been unplugged fails loudly instead
   * of being quietly swapped for another one.
   *
   * Read at capture time rather than held: the value is only consulted when
   * the microphone is opened, so changing it mid-encounter does nothing until
   * the next start or resume. That is the point — the device cannot change
   * under a running recording.
   */
  deviceId?: string | null;
  /** Called when server transcription returns audio-level diarized speaker segments. */
  onAcousticSegments?: (segments: Array<{ start: number; end: number; text: string; speakerId?: string }>) => void;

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
  remoteMicrophone,
  captureMode = 'microphone',
  browserPreview = false,
  retainAudio = false,
  onFlushSegment,
  patientId = null,
  authoritative = 'server',
  language = null,
  aiConsent = false,
  deviceId = null,
  onAcousticSegments,
  onLifecycle,
}: VoiceDictationOptions = {}) {
  const translate = useUiTranslation();
  const practice = usePracticeJurisdiction();
  const permitBrowserSpeech = !practice.loading && !practice.failed && practice.code !== 'US';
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
  /** The latest `livePreview`, for the recognition handlers installed once on mount. */
  const livePreviewRef = useRef(false);
  /** Lets the preview restart itself without re-reading stale state. */
  const listeningRef = useRef(false);

  // Capture runs on every path, not just the server fallback. Browser
  // recognition consumes the microphone without ever handing back audio, so
  // retaining a recording means running our own capture graph alongside it.
  const streamRef = useRef<MediaStream | null>(null);
  const captureSourcesRef = useRef<CaptureSources | null>(null);
  const disconnectMixRef = useRef<(() => void) | null>(null);
  const openingEpochRef = useRef(0);
  const captureErrorRef = useRef<string | null>(null);
  const [sourceLevels, setSourceLevels] = useState<CaptureLevels>({ microphone: 0, call: 0 });
  const ctxRef = useRef<AudioContext | null>(null);
  const nodeRef = useRef<AudioNode | null>(null);
  const disposeCaptureRef = useRef<(() => void) | null>(null);
  const captureEpochRef = useRef(0);
  const activeCaptureId = useRef<string | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const pcmRef = useRef<Int16Array[]>([]);
  const captureFailedRef = useRef(false);
  const flushQueueRef = useRef<RecordingFlushQueue | null>(null);
  const [flushFailed, setFlushFailed] = useState(false);
  const [isSavingRecovery, setIsSavingRecovery] = useState(false);
  // isListening only becomes true once recognition reports it, which is after
  // the microphone prompt resolves. Without this, a second click during that
  // window opens a second capture graph and orphans the first stream.
  const startingRef = useRef(false);

  /**
   * The recorder's state, for the scribe.
   *
   * `isListening` is kept exactly as it was and still means what it always
   * meant, because the chat box, the vitals form and the note editor are built
   * on it and none of them can pause. The state machine runs *alongside* it and
   * only on the server path, where an encounter can also be pausing, paused,
   * interrupted or finishing — distinctions a single boolean cannot carry and
   * which the screen has to be able to draw.
   *
   * The ref shadows the state because the audio callbacks, the watchdog and the
   * MediaStreamTrack listeners are all installed once and would otherwise close
   * over the state from the render that installed them.
   */
  const [recordingState, setRecordingState] = useState<RecordingState>('ready');
  const stateRef = useRef<RecordingState>('ready');
  useReloadBlocker(() => isActiveEncounter(stateRef.current) || startingRef.current || isListening ||
    isTranscribing || isSavingRecovery || flushFailed || canRetry || (Boolean(audio) && !onFlushSegment));

  /** Why capture stopped on its own, when it did. Null while nothing is wrong. */
  const [interruption, setInterruption] = useState<InterruptionReason | null>(null);

  /** Wall-clock start of the encounter, for elapsed time. */
  const encounterStartRef = useRef<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [capturedSeconds, setCapturedSeconds] = useState(0);

  /** When a buffer last arrived, and when one last contained sound. */
  const lastBufferAtRef = useRef(0);
  const lastLoudAtRef = useRef(0);
  const [lowInput, setLowInput] = useState(false);

  /**
   * Moves the machine, and reports whether the event applied.
   *
   * A false return is not an error — it is the guard. A second Record click, a
   * getUserMedia promise resolving after the clinician paused, a track ending
   * after an interruption has already been reported: all of them arrive here,
   * are refused, and change nothing.
   */
  const dispatch = useCallback((event: RecordingEvent): boolean => {
    const next = nextState(stateRef.current, event);
    if (next === null) return false;
    stateRef.current = next;
    setRecordingState(next);
    return true;
  }, []);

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
            ? ui('Microphone access is blocked. Allow it for this site in your browser settings, then try again.')
            : ui('Speech recognition stopped. Try again, or type instead.'),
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
        if (listeningRef.current && livePreviewRef.current) {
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
  const mode: DictationMode = !permitBrowserSpeech || remoteMicrophone || authoritative === 'server' || !browserSupported ? 'server' : 'browser';

  /**
   * Whether the browser preview would be describing a different microphone.
   *
   * SpeechRecognition has no device parameter anywhere in its API — it opens
   * its own capture on the system default. So when the clinician has
   * deliberately chosen a non-default microphone, the words on screen come
   * from the laptop lid while the encounter is being recorded from the headset.
   * That is worse than showing nothing: it looks like evidence the recording is
   * working, from audio that is not being recorded.
   */
  const previewWouldMismatch = mode === 'server' && (Boolean(remoteMicrophone)||captureMode !== 'microphone' || !previewMatchesCapture(deviceId));

  // Recognition runs alongside the recording purely to show words as they are
  // spoken. Without it a server-transcribed consultation shows nothing at all
  // until the clinician stops talking — so it is suppressed only when it would
  // be transcribing the wrong microphone.
  const livePreview = permitBrowserSpeech && browserPreview && browserSupported && mode === 'server' && !previewWouldMismatch;
  livePreviewRef.current = livePreview;

  // Switched off while the recording runs: the speech service must stop
  // receiving audio now, not at the next pause.
  useEffect(() => {
    if (livePreview || !previewOnlyRef.current) return;
    recognitionRef.current?.abort();
    setInterimTranscript('');
    setPreview('');
  }, [livePreview]);

  const cleanupRecorder = useCallback(() => {
    ++openingEpochRef.current;
    disconnectMixRef.current?.();
    disconnectMixRef.current = null;
    captureSourcesRef.current?.stop();
    captureSourcesRef.current = null;
    streamRef.current = null;
    disposeCaptureRef.current?.();
    disposeCaptureRef.current = null;
    sourceRef.current?.disconnect();
    // captureSources.stop() already detached and stopped both source streams.
    if (ctxRef.current) ctxRef.current.onstatechange = null;
    ctxRef.current?.close().catch(() => undefined);
    nodeRef.current = null;
    sourceRef.current = null;
    streamRef.current = null;
    ctxRef.current = null;
  }, []);

  /**
   * Lets the interruption path reach flushPending, which is defined below it.
   * They are mutually recursive in construction order only.
   */
  const flushPendingRef = useRef<((stopping?: boolean) => Promise<boolean>) | null>(null);

  /**
   * Records that capture stopped without being asked to.
   *
   * Never resumes and never finishes on its own. Both would be guesses about a
   * consultation that is still happening in the room: an automatic finish files
   * a half-recorded encounter as complete, and an automatic resume produces a
   * recording with a hole in it that nobody knows the shape of. The audio
   * captured so far is flushed, the microphone is released, and the clinician
   * is told — the decision is theirs.
   */
  const interrupt = useCallback((reason: InterruptionReason) => {
    // Refused when the encounter is already interrupted, finishing or stopped,
    // so the first cause reported is the one shown — a dying device tends to
    // fire several of these within a few milliseconds of each other.
    if (!dispatch('interrupt')) return;
    setInterruption(reason);
    listeningRef.current = false;
    if (previewOnlyRef.current) {
      recognitionRef.current?.stop();
      previewOnlyRef.current = false;
    }
    setIsListening(false);
    // The tail is written durably before the graph goes away. Samples already
    // in pcmRef survive regardless; this is what makes them survive a crash.
    void flushPendingRef.current?.(true);
    cleanupRecorder();
    setCapturedSeconds(durationSeconds(pcmRef.current));
  }, [cleanupRecorder, dispatch]);


  /**
   * Opens the capture graph. Resolves false when the microphone is unavailable
   * so the caller can decide whether that is fatal: on the server path it is,
   * on the browser path recognition can still run and only the recording is
   * lost.
   */
  const startCapture = useCallback(async (
    /**
     * False when resuming. The samples captured before the pause are still in
     * pcmRef and the flush queue still mark how much of them is durable; resetting
     * either would either discard the first half of the consultation or upload
     * it a second time as a duplicate segment.
     */
    resetBuffer = true,
  ): Promise<boolean> => {
    const openingEpoch = ++openingEpochRef.current;
    captureErrorRef.current = null;
    try {
      const sources = remoteMicrophone ? await remoteMicrophone() : await acquireCaptureSources(captureMode, constraintsFor(deviceId));
      if (openingEpoch !== openingEpochRef.current) { sources.stop(); return false; }
      captureSourcesRef.current = sources;
      const stream = sources.microphone;
      streamRef.current = stream;
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      sourceRef.current = source;
      if (resetBuffer) {
        activeCaptureId.current = globalThis.crypto?.randomUUID?.() ?? null;
        ++captureEpochRef.current;
        flushQueueRef.current?.cancel();
        pcmRef.current = [];
        const queue = onFlushSegment ? new RecordingFlushQueue(pcmRef.current, onFlushSegment, () => {
          if (flushQueueRef.current !== queue) return;
          setFlushFailed(queue.failed);
          setIsSavingRecovery(queue.saving);
        }) : null;
        flushQueueRef.current = queue;
        setFlushFailed(false);
        setIsSavingRecovery(false);
      }
      const now = performance.now();
      lastBufferAtRef.current = now;
      lastLoudAtRef.current = now;
      setLowInput(false);
      const inputRate = ctx.sampleRate;
      const resample = pcmResampler(inputRate);
      const capture = await createPcmCapture(ctx, (block) => {
        if (ctxRef.current !== ctx) return;
        // Proof that the graph is alive, recorded before anything can go wrong
        // with the sample itself. A silent room still lands here every ~85 ms,
        // which is exactly why an absence of buffers means something different
        // from an absence of sound.
        lastBufferAtRef.current = performance.now();
        let sum = 0;
        for (let i = 0; i < block.length; i++) sum += block[i] * block[i];
        if (Math.sqrt(sum / block.length) > LOW_INPUT_RMS) {
          lastLoudAtRef.current = lastBufferAtRef.current;
        }
        const samples = resample(block);
        appendPcmChunks(pcmRef.current, samples, flushQueueRef.current?.sealedChunks ?? 0);
      });
      // Navigation/interrupt can dispose the graph while the module loads.
      if (ctxRef.current !== ctx) { capture.dispose(); return false; }
      const node = capture.node;
      nodeRef.current = node;
      disposeCaptureRef.current = capture.dispose;

      // The microphone going away mid-consultation. track.stop() raises this
      // too, which is why cleanupRecorder detaches the handler before stopping.
      for (const track of stream.getTracks()) {
        track.onended = () => interrupt('device-disconnected');
      }
      for (const track of sources.call?.getTracks() ?? []) {
        track.onended = () => {
          setError(ui('Call sharing stopped. Capture is paused; share the call audio again before resuming.'));
          interrupt('device-disconnected');
        };
        if (track.kind === 'audio') track.onmute = () => {
          setError(ui('Shared call audio became unavailable. Capture is paused; check the call source before resuming.'));
          interrupt('device-disconnected');
        };
      }

      // iOS Safari suspends the context for a phone call or a Siri invocation
      // and reports 'interrupted'; a backgrounded tab can land on 'suspended'.
      // Either way the graph has stopped pulling audio.
      ctx.onstatechange = () => {
        if (ctxRef.current !== ctx) return;
        // Only once capture is actually under way. A context can be born
        // suspended under an autoplay policy and report itself before the first
        // buffer ever arrives, which is a slow start, not an interruption.
        if (stateRef.current !== 'recording') return;
        if (ctx.state !== 'running') interrupt('audio-suspended');
      };

      if (sources.call) disconnectMixRef.current = connectTelehealthAudio(ctx, sources, node, setSourceLevels);
      else source.connect(node);
      // Keep the graph connected to a destination on both capture paths.
      // A zero gain keeps the clinician's own voice from being played back
      // through the speakers, which would otherwise feed back into the mic.
      const sink = ctx.createGain();
      sink.gain.value = 0;
      node.connect(sink);
      sink.connect(ctx.destination);
      return true;
    } catch (cause) {
      if (captureMode === 'telehealth'||remoteMicrophone) captureErrorRef.current = cause instanceof Error ? cause.message : ui('Audio capture failed.');
      cleanupRecorder();
      return false;
    }
  }, [cleanupRecorder, deviceId, interrupt, onFlushSegment, captureMode,remoteMicrophone]);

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
    return { blob: encodeWav(chunks), durationSeconds: seconds,
      ...(activeCaptureId.current ? { captureId: activeCaptureId.current } : {}) };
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
   * The queue owns immutable retry boundaries. Final requests join the active
   * upload and then write the tail instead of returning early and losing it.
   */
  const flushPending = useCallback((stopping = false) =>
    flushQueueRef.current?.flush(stopping) ?? Promise.resolve(true), []);

  flushPendingRef.current = flushPending;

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
   * Watches that audio is still arriving, and keeps the two clocks apart.
   *
   * Runs for the whole encounter rather than only while capturing, because the
   * elapsed clock has to keep moving through a pause — that is the difference
   * the clinician is being shown. Captured seconds come from the samples
   * themselves, so a paused encounter's captured time simply stops advancing
   * while elapsed time does not.
   */
  useEffect(() => {
    if (mode !== 'server' || !isActiveEncounter(recordingState)) return;
    const tick = () => {
      setCapturedSeconds(durationSeconds(pcmRef.current));
      if (encounterStartRef.current !== null) {
        setElapsedSeconds((performance.now() - encounterStartRef.current) / 1000);
      }
      if (stateRef.current !== 'recording') return;
      const now = performance.now();
      if (now - lastBufferAtRef.current > CAPTURE_STALL_MS) {
        interrupt('capture-stalled');
        return;
      }
      // A warning, never an interruption: the recording is running fine and
      // the room is simply quiet.
      setLowInput(now - lastLoudAtRef.current > LOW_INPUT_GRACE_MS);
    };
    const timer = setInterval(tick, WATCHDOG_MS);
    return () => clearInterval(timer);
  }, [interrupt, mode, recordingState]);

  /**
   * Permission being withdrawn from the browser's own UI while recording.
   *
   * Chrome ends the track as well, so this mostly just gives the clinician the
   * accurate reason rather than "disconnected" — but whichever arrives first
   * wins and the other is refused by the state machine, so the message matches
   * whichever the browser actually told us.
   */
  useEffect(() => {
    if (mode !== 'server' || !isActiveEncounter(recordingState)) return;
    if (!navigator.permissions?.query) return;
    let status: PermissionStatus | null = null;
    const onChange = () => {
      if (status && status.state !== 'granted' && stateRef.current === 'recording') {
        interrupt('permission-revoked');
      }
    };
    navigator.permissions
      // Not in every lib.dom's PermissionName union, though the browsers that
      // matter here implement it.
      .query({ name: 'microphone' as PermissionName })
      .then((s) => {
        status = s;
        s.addEventListener('change', onChange);
      })
      .catch(() => undefined);
    return () => status?.removeEventListener('change', onChange);
  }, [interrupt, mode, recordingState]);

  /**
   * Sends captured audio for transcription, in segments when the recording is
   * long enough to exceed the request limit. Text is appended in order; a
   * failed segment aborts the rest rather than silently stitching a transcript
   * with a hole in it.
   */
  const transcribeCaptured = useCallback(async (chunks: Int16Array[], isRetry = false) => {
    const totalBytes = chunks.reduce((n, c) => n + c.length * 2, 0);
    if (totalBytes < 2048) {
      setError(ui('That recording was empty. Please try again.'));
      return;
    }

    const segments = segmentForTranscription(chunks, MAX_SEGMENT_SECONDS);
    setIsTranscribing(true);
    try {
      const pieces: string[] = [];
      const acousticSegments: Array<{ start: number; end: number; text: string; speakerId?: string }> = [];

      for (let i = 0; i < segments.length; i++) {
        const { data, error } = await transcribeAudio(
          segments[i],
          `recording-${i + 1}.wav`,
          patientId,
          language,
          aiConsent,
        );
        // Transcription requires a real user — it records a PHI disclosure
        // against them before the audio leaves. transcribeAudio already tries
        // a token refresh once, so a 401 here means the session is genuinely
        // gone, and saying so beats reporting it as a transcription failure.
        if (error?.status === 401) {
          setError(ui('Your session has expired. Sign in again, then retry this recording.'));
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
        if (data?.diarized && data.segments?.length) {
          acousticSegments.push(...data.segments);
        }
      }

      const text = pieces.join(' ').trim();
      if (text) {
        setTranscript(prev => (prev ? prev + ' ' : '') + text);
        // The preview described the same speech, less accurately. Keeping it
        // would duplicate the whole segment.
        setPreview('');
      }
      if (acousticSegments.length > 0) {
        onAcousticSegments?.(acousticSegments);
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
      setError(e instanceof Error ? e.message : ui('Transcription failed'));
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
  }, [patientId, language, aiConsent, onLifecycle, onAcousticSegments, keepForRetry, discardRetry]);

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
    if (isListening || startingRef.current || isTranscribing ||
      flushQueueRef.current?.saving || flushQueueRef.current?.failed) return;
    startingRef.current = true;
    setError(null);
    setAudioTooLarge(false);

    // The duplicate-start guard, as a transition rather than a flag: 'start'
    // applies in 'ready' and nowhere else, so a second click during the
    // permission prompt is simply not an event the machine has.
    if (mode === 'server' && !dispatch('start')) {
      startingRef.current = false;
      return;
    }

    try {
      const captured = capturing ? await startCapture() : false;
      captureFailedRef.current = capturing && !captured;

      if (mode === 'server') {
        if (!captured) {
          dispatch('startFailed');
          setError(captureErrorRef.current ?? ui('Microphone access is needed to record. Allow it and try again.'));
          onLifecycle?.('recording_failed', 'mic_permission_denied');
          return;
        }
        // The stale-callback guard. A permission prompt can sit open for a long
        // time; by the time it resolves the clinician may have reset the panel.
        // 'started' is only accepted from 'starting', so a superseded reply
        // releases the microphone it was just handed instead of quietly
        // recording with it.
        if (!dispatch('started')) {
          cleanupRecorder();
          return;
        }
        setInterruption(null);
        encounterStartRef.current = performance.now();
        setElapsedSeconds(0);
        setCapturedSeconds(0);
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
        setError(ui('Speech recognition could not start. Try again, or type instead.'));
        cleanupRecorder();
      }
    } finally {
      startingRef.current = false;
    }
  }, [capturing, cleanupRecorder, dispatch, isListening, isTranscribing, livePreview, mode, onLifecycle, startCapture]);

  /**
   * Stops capturing without ending the encounter.
   *
   * The microphone is genuinely released — the stream stopped and the context
   * closed — rather than merely ignored. A paused recording that still holds
   * the device leaves the browser's recording indicator lit through a
   * conversation the clinician has just stepped out of, which is precisely the
   * thing a pause button is pressed to prevent.
   *
   * pcmRef is left alone. It is append-only for the whole encounter and
   * the flush queue keeps marking how much is durable, so resuming appends
   * after what is already there: the segments stay in order and none is written
   * twice. The tail is flushed on the way out, so a pause is also a save point.
   */
  const pauseListening = useCallback(() => {
    if (mode !== 'server') return;
    if (!dispatch('pause')) return;

    // Cleared first so onend does not restart the preview we are stopping.
    listeningRef.current = false;
    if (previewOnlyRef.current) {
      recognitionRef.current?.stop();
      previewOnlyRef.current = false;
    }
    setIsListening(false);
    setLowInput(false);

    // Release the microphone before waiting on storage. A slow or failed
    // upload must never keep capturing a conversation after Pause was pressed.
    cleanupRecorder();

    void (async () => {
      try {
        await flushPending(true);
      } finally {
        // An interruption can be resumed before this save settles. Never
        // close the newly opened capture graph from an old pause callback.
        if (stateRef.current === 'pausing') {
          setCapturedSeconds(durationSeconds(pcmRef.current));
          dispatch('paused');
        }
      }
    })();
  }, [cleanupRecorder, dispatch, flushPending, mode]);

  /**
   * Re-opens the microphone and carries on the same encounter.
   *
   * Deliberate in every case, including after an interruption: there is no path
   * from 'interrupted' back to 'recording' that does not go through somebody
   * pressing this. Re-opening can fail — the device may be gone, or permission
   * withdrawn, in the minutes since it was released — which is why resume goes
   * back through 'starting' and can land on 'ready' rather than pretending.
   */
  const resumeListening = useCallback(async () => {
    if (mode !== 'server') return;
    if (!dispatch('resume')) return;
    setError(null);
    // Acknowledged by the act of pressing Resume. If re-opening then fails, the
    // error says so — one current message beats a stale banner beside a new one.
    setInterruption(null);

    // resetBuffer false: everything captured before the pause stays, and
    // the flush queue still marks the durable boundary within it.
    const captured = await startCapture(false);
    if (!captured) {
      // Back to 'paused', not 'ready'. The encounter is still live and still
      // holds everything captured before the pause — which stays finishable,
      // and resumable again once the device is plugged back in.
      dispatch('resumeFailed');
      setError(captureErrorRef.current ?? ui('The microphone could not be re-opened. Check it is connected, then resume again.'));
      // Deliberately not an interruption: nothing was interrupted, a restart
      // failed. The audio already captured is untouched.
      return;
    }
    if (!dispatch('started')) {
      cleanupRecorder();
      return;
    }

    setIsListening(true);
    listeningRef.current = true;

    if (livePreview && recognitionRef.current) {
      previewOnlyRef.current = true;
      try {
        recognitionRef.current.start();
      } catch {
        /* The preview is optional; the recording has already resumed. */
      }
    }
  }, [cleanupRecorder, dispatch, livePreview, mode, startCapture]);

  const stopListening = useCallback(() => {
    // Finishing is allowed from paused and from interrupted, where isListening
    // is already false: audio captured before a pause or a dead microphone is
    // still a consultation and still worth transcribing.
    if (!isListening && !(mode === 'server' && canFinish(stateRef.current))) return;

    if (mode === 'server') {
      if (!dispatch('finish')) return;
      // Cleared first so onend does not restart the preview we are stopping.
      listeningRef.current = false;
      if (previewOnlyRef.current) {
        recognitionRef.current?.stop();
        previewOnlyRef.current = false;
      }

      const chunks = pcmRef.current;
      const epoch = captureEpochRef.current;
      // Release the microphone immediately. The finishing state remains until
      // both transcription and the queued final save settle, so no new capture
      // or note attachment can overtake the last source-audio write.
      const recording = finishCapture();
      if (recording && retainAudio) setAudio(recording);
      setIsListening(false);
      setLowInput(false);
      setInterruption(null);
      encounterStartRef.current = null;
      void (async () => {
        const [saved] = await Promise.all([flushPending(true), transcribeCaptured(chunks)]);
        if (captureEpochRef.current !== epoch) return;
        if (saved) {
          flushQueueRef.current = null;
          pcmRef.current = [];
        }
        dispatch('finished');
      })();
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
  }, [capturing, dispatch, finishCapture, flushPending, isListening, mode, retainAudio, transcribeCaptured]);

  /**
   * Recognition can end on its own — a mic error, or the browser's own silence
   * timeout — without stopListening ever running. Capture would otherwise keep
   * the microphone open indefinitely, so it is torn down whenever listening
   * stops with a stream still live. stopListening's own path has already
   * cleared streamRef by this point, so this does not double-fire.
   */
  useEffect(() => {
    if (isListening || !streamRef.current) return;
    // Not during an encounter. Pause, interruption and finish all tear the
    // graph down themselves, and this net would otherwise fire on the way into
    // a pause and discard the samples the pause exists to keep.
    if (isActiveEncounter(stateRef.current)) return;
    const recording = finishCapture();
    if (recording && retainAudio) setAudio(recording);
    pcmRef.current = [];
  }, [finishCapture, isListening, retainAudio]);

  useEffect(() => () => {
    ++captureEpochRef.current;
    flushQueueRef.current?.cancel();
    flushQueueRef.current = null;
    stateRef.current = 'ready';
    cleanupRecorder();
  }, [cleanupRecorder]);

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

  const clearRecoveryAudio = useCallback(() => {
    if (isActiveEncounter(stateRef.current) || flushQueueRef.current?.saving) return;
    flushQueueRef.current?.cancel();
    flushQueueRef.current = null;
    pcmRef.current = [];
    setFlushFailed(false);
    setIsSavingRecovery(false);
  }, []);

  const retryRecoverySave = useCallback(async () => {
    if (isActiveEncounter(stateRef.current)) return;
    const queue = flushQueueRef.current;
    if (queue && await queue.flush(true) && flushQueueRef.current === queue) clearRecoveryAudio();
  }, [clearRecoveryAudio]);

  const clearAudio = useCallback(() => {
    clearRecoveryAudio();
    setAudio(null);
    setAudioTooLarge(false);
  }, [clearRecoveryAudio]);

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
  const audioOnlyInMemory =
    mode === 'server' &&
    // Paused and interrupted encounters hold captured audio too, and closing
    // the tab on one loses whatever has not been flushed yet.
    (isListening || isTranscribing || canRetry || flushFailed || isSavingRecovery || isActiveEncounter(recordingState));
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

  // Capturing audio is activity: the idle sign-out must not end a hands-free visit (src/lib/sessionActivity.ts).
  useEffect(() => (isListening || recordingState === 'recording' ? holdSessionActive() : undefined), [isListening, recordingState]);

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
    sourceLevels,
    captureMode,
    isListening,
    /**
     * The scribe's view of the recorder. Server path only — short-field
     * dictation stays on `isListening`, which is unchanged.
     */
    recordingState,
    /**
     * True only while audio is genuinely being captured. The screen may say
     * "Recording" when this is true and must not when it is false.
     */
    isRecording: recordingState === 'recording',
    /** Why capture stopped on its own, or null. Needs a deliberate resume. */
    interruption,
    /**
     * The input has been near-silent for a while. A warning about the room or
     * the headset, deliberately not an error: the recording is running and
     * everything captured is being kept.
     */
    lowInput,
    /** Seconds of audio actually captured — does not advance while paused. */
    capturedSeconds,
    currentCaptureId: activeCaptureId.current,
    /** Seconds since the encounter began, including time spent paused. */
    elapsedSeconds,
    /**
     * The browser preview is suppressed because a non-default microphone was
     * chosen and SpeechRecognition cannot be pointed at it. Callers show this
     * so the absence of live words is not read as a failed recording.
     */
    previewUnavailableForDevice: browserPreview && previewWouldMismatch && browserSupported,
    pauseListening,
    resumeListening,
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
    /** In the interface language when it is one of ours; as the server wrote it otherwise. */
    error: error === null ? null : translate(error),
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
    isSavingRecovery,
    retryRecoverySave,
    clearRecoveryAudio,
    startListening,
    stopListening,
    toggleListening,
    clearTranscript,
    clearAudio,
  };
}
