/**
 * What the recorder is doing, as a state machine rather than a pile of booleans.
 *
 * The scribe previously had one flag, `isListening`, and derived everything
 * from it. That works while a recording can only be running or not, and stops
 * working the moment it can also be pausing, paused, interrupted or finishing:
 * "not listening" would mean all of ready, paused and interrupted at once, and
 * the screen cannot tell a clinician which.
 *
 * The transitions are here, separate from the recorder, for the same reason
 * recordingRecovery.ts is separate: MediaStream, AudioContext and
 * ScriptProcessorNode cannot be held still in a unit test, and these rules can.
 * Two of the requirements are pure state questions and are tested as such —
 * that a second Record click during startup cannot open a second capture graph,
 * and that a reply from an async operation that has been superseded cannot move
 * the machine.
 */

export type RecordingState =
  /** Nothing captured yet, or the previous encounter is finished. */
  | 'ready'
  /** getUserMedia is open; permission may still be pending. */
  | 'starting'
  /** Capturing. The only state that may show "Recording". */
  | 'recording'
  /** Pause requested; the tail is being flushed and the microphone released. */
  | 'pausing'
  /** Deliberately paused. Audio so far is kept and durable. */
  | 'paused'
  /** Capture stopped on its own. Needs a deliberate resume — never automatic. */
  | 'interrupted'
  /** Stopping for good: final flush, then transcription. */
  | 'finishing';

export type RecordingEvent =
  | 'start'
  | 'started'
  | 'startFailed'
  | 'resumeFailed'
  | 'pause'
  | 'paused'
  | 'resume'
  | 'interrupt'
  | 'finish'
  | 'finished'
  | 'reset';

/**
 * The transition table. `null` means the event does not apply in this state and
 * is ignored — which is the mechanism behind two of the requirements rather
 * than a detail of it:
 *
 *   A second 'start' while already 'starting' or 'recording' returns null, so
 *   double-clicking Record cannot open a second microphone stream.
 *
 *   'started' is only accepted from 'starting'. A getUserMedia promise that
 *   resolves after the clinician has already pressed Pause, or after an
 *   interruption, cannot drag the machine back into 'recording'.
 */
const TRANSITIONS: Record<RecordingState, Partial<Record<RecordingEvent, RecordingState>>> = {
  ready: { start: 'starting', reset: 'ready' },
  // 'startFailed' and 'resumeFailed' both mean getUserMedia refused, and they
  // land in different places on purpose. A first start that fails has captured
  // nothing, so 'ready' is the truth. A *resume* that fails is a live encounter
  // holding minutes of consultation audio: dropping it to 'ready' would put
  // that audio beyond both Finish and a second Resume, and the recording would
  // be lost to a microphone that was merely unplugged during the pause.
  starting: {
    started: 'recording',
    startFailed: 'ready',
    resumeFailed: 'paused',
    interrupt: 'interrupted',
    reset: 'ready',
  },
  recording: { pause: 'pausing', finish: 'finishing', interrupt: 'interrupted', reset: 'ready' },
  pausing: { paused: 'paused', interrupt: 'interrupted', finish: 'finishing', reset: 'ready' },
  // Resume re-opens the microphone, so it goes back through 'starting' — the
  // device may be gone, or permission withdrawn, since it was released.
  paused: { resume: 'starting', finish: 'finishing', reset: 'ready' },
  // An interruption is left for the clinician to act on. There is deliberately
  // no automatic path back to 'recording': capture stopping without anybody
  // asking is exactly when silently resuming would produce a recording nobody
  // knows the shape of.
  interrupted: { resume: 'starting', finish: 'finishing', reset: 'ready' },
  finishing: { finished: 'ready', reset: 'ready' },
};

/** The state this event leads to, or null when it does not apply. */
export function nextState(state: RecordingState, event: RecordingEvent): RecordingState | null {
  return TRANSITIONS[state][event] ?? null;
}

/** Whether the microphone is open and samples are being kept. */
export function isCapturing(state: RecordingState): boolean {
  return state === 'recording';
}

/**
 * Whether the screen may say "Recording".
 *
 * Only the one state. If capture has actually stopped — paused, interrupted,
 * or still starting — saying "Recording" tells a clinician the consultation is
 * being captured when it is not, which is the failure this whole state machine
 * exists to make impossible.
 */
export function showsRecording(state: RecordingState): boolean {
  return state === 'recording';
}

/** An encounter is under way: started, and not finished or reset. */
export function isActiveEncounter(state: RecordingState): boolean {
  return state !== 'ready';
}

export function canPause(state: RecordingState): boolean {
  return state === 'recording';
}

export function canResume(state: RecordingState): boolean {
  return state === 'paused' || state === 'interrupted';
}

/**
 * Finishing is allowed from a stopped state as well as a running one. An
 * encounter that was paused, or whose microphone died, still has audio worth
 * transcribing, and forcing a resume first would mean re-opening a microphone
 * purely to close it again.
 */
export function canFinish(state: RecordingState): boolean {
  return state === 'recording' || state === 'paused' || state === 'interrupted' || state === 'pausing';
}

/**
 * Whether the patient may still be changed.
 *
 * Locked for the whole encounter, not just while capturing. Audio already
 * captured belongs to the patient it was captured for, and a paused encounter
 * whose patient could be swapped would file it against the wrong chart — the
 * hazard encounterIdentity.ts exists to close, arriving through pause.
 */
export function patientLocked(state: RecordingState): boolean {
  return isActiveEncounter(state);
}

/** Whether a deliberate device change is allowed right now. */
export function canChangeDevice(state: RecordingState): boolean {
  return state === 'ready' || state === 'paused' || state === 'interrupted';
}

/**
 * Why capture stopped without anybody asking it to.
 *
 * Kept apart from CaptureFailure, which describes a microphone that would not
 * open in the first place. These are all failures of a microphone that was
 * already working, mid-consultation, which is the worse case: audio has
 * already been captured and has to survive.
 */
export type InterruptionReason =
  | 'device-disconnected'
  | 'permission-revoked'
  | 'audio-suspended'
  | 'capture-stalled';

export function describeInterruption(reason: InterruptionReason): string {
  switch (reason) {
    case 'device-disconnected':
      return 'The microphone was disconnected, so recording stopped.';
    case 'permission-revoked':
      return 'Microphone access was withdrawn, so recording stopped.';
    case 'audio-suspended':
      return 'The browser suspended audio capture, so recording stopped.';
    default:
      return 'Recording stopped — no audio was arriving from the microphone.';
  }
}
