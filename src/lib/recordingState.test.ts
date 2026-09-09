import { describe, it, expect } from 'vitest';
import {
  canChangeDevice,
  canFinish,
  canPause,
  canResume,
  isCapturing,
  nextState,
  patientLocked,
  showsRecording,
  type RecordingState,
} from './recordingState';

const ALL: RecordingState[] = [
  'ready',
  'starting',
  'recording',
  'pausing',
  'paused',
  'interrupted',
  'finishing',
];

/** Walks a sequence of events, ignoring the ones the machine refuses. */
function run(from: RecordingState, ...events: Parameters<typeof nextState>[1][]): RecordingState {
  return events.reduce<RecordingState>((state, event) => nextState(state, event) ?? state, from);
}

describe('recording state machine', () => {
  it('runs a whole encounter: start, pause, resume, finish', () => {
    expect(run('ready', 'start')).toBe('starting');
    expect(run('ready', 'start', 'started')).toBe('recording');
    expect(run('ready', 'start', 'started', 'pause')).toBe('pausing');
    expect(run('ready', 'start', 'started', 'pause', 'paused')).toBe('paused');
    // Resume goes back through 'starting': the microphone was released, so it
    // has to be re-opened and can fail.
    expect(run('ready', 'start', 'started', 'pause', 'paused', 'resume')).toBe('starting');
    expect(run('ready', 'start', 'started', 'pause', 'paused', 'resume', 'started')).toBe('recording');
    expect(run('ready', 'start', 'started', 'finish')).toBe('finishing');
    expect(run('ready', 'start', 'started', 'finish', 'finished')).toBe('ready');
  });

  it('refuses a second start, so a double click cannot open two microphones', () => {
    // The requirement stated as a transition: 'start' applies in 'ready' and
    // nowhere else. A rapid second click during startup, or during recording,
    // is simply not an event the machine has.
    expect(nextState('starting', 'start')).toBeNull();
    expect(nextState('recording', 'start')).toBeNull();
    expect(nextState('pausing', 'start')).toBeNull();
    expect(nextState('finishing', 'start')).toBeNull();
  });

  it('ignores a getUserMedia reply that arrives after the clinician moved on', () => {
    // The stale-callback case. Permission prompts can sit for a long time; by
    // the time one resolves the clinician may have pressed Pause or the device
    // may have died. 'started' is only accepted from 'starting'.
    expect(nextState('paused', 'started')).toBeNull();
    expect(nextState('interrupted', 'started')).toBeNull();
    expect(nextState('finishing', 'started')).toBeNull();
    expect(nextState('ready', 'started')).toBeNull();
  });

  it('does not let an interruption resume itself', () => {
    // There is no 'started' path out of 'interrupted' — only a deliberate
    // 'resume', which re-opens the microphone through 'starting'.
    expect(nextState('interrupted', 'started')).toBeNull();
    expect(nextState('interrupted', 'resume')).toBe('starting');
  });

  it('refuses overlapping pause and resume', () => {
    expect(nextState('pausing', 'pause')).toBeNull();
    expect(nextState('paused', 'pause')).toBeNull();
    expect(nextState('recording', 'resume')).toBeNull();
    expect(nextState('starting', 'resume')).toBeNull();
  });

  it('says "Recording" in exactly one state', () => {
    // The safety property. Anything else on screen while capture has stopped
    // tells the clinician the consultation is being captured when it is not.
    expect(ALL.filter(showsRecording)).toEqual(['recording']);
    expect(ALL.filter(isCapturing)).toEqual(['recording']);
  });

  it('can finish from paused and from interrupted', () => {
    // Audio already captured is worth transcribing. Requiring a resume first
    // would mean re-opening a microphone purely to close it again.
    expect(run('ready', 'start', 'started', 'pause', 'paused', 'finish')).toBe('finishing');
    expect(run('ready', 'start', 'started', 'interrupt', 'finish')).toBe('finishing');
    expect(ALL.filter(canFinish)).toEqual(['recording', 'pausing', 'paused', 'interrupted']);
  });

  it('keeps the patient locked for the whole encounter, not just while capturing', () => {
    // Audio already captured belongs to the patient it was captured for. A
    // paused encounter whose patient could be swapped would file it against
    // the wrong chart.
    expect(patientLocked('ready')).toBe(false);
    for (const state of ALL.filter((s) => s !== 'ready')) {
      expect(patientLocked(state), `${state} must keep the patient locked`).toBe(true);
    }
  });

  it('allows a deliberate device change only while stopped', () => {
    expect(ALL.filter(canChangeDevice)).toEqual(['ready', 'paused', 'interrupted']);
    expect(canChangeDevice('recording')).toBe(false);
  });

  it('allows pause and resume only where they mean something', () => {
    expect(ALL.filter(canPause)).toEqual(['recording']);
    expect(ALL.filter(canResume)).toEqual(['paused', 'interrupted']);
  });

  it('can be interrupted from any state where the microphone is open', () => {
    expect(nextState('starting', 'interrupt')).toBe('interrupted');
    expect(nextState('recording', 'interrupt')).toBe('interrupted');
    expect(nextState('pausing', 'interrupt')).toBe('interrupted');
    // Not while paused: the microphone is already released, so there is
    // nothing left to be interrupted. A device that vanished meanwhile is
    // discovered on resume, as a start failure.
    expect(nextState('paused', 'interrupt')).toBeNull();
  });

  it('keeps a failed resume in the encounter, but a failed start out of it', () => {
    // The distinction is the whole reason both events exist. A first start that
    // fails has captured nothing. A resume that fails is holding minutes of
    // consultation audio, and 'ready' would put it beyond both Finish and a
    // second Resume — losing a recording to a device unplugged during a pause.
    expect(run('ready', 'start', 'startFailed')).toBe('ready');
    expect(run('ready', 'start', 'started', 'pause', 'paused', 'resume', 'resumeFailed')).toBe('paused');
    expect(canFinish(run('ready', 'start', 'started', 'pause', 'paused', 'resume', 'resumeFailed'))).toBe(true);
    expect(canResume(run('ready', 'start', 'started', 'pause', 'paused', 'resume', 'resumeFailed'))).toBe(true);
  });

  it('always accepts a reset, so unmount cannot strand the machine', () => {
    for (const state of ALL) expect(nextState(state, 'reset')).toBe('ready');
  });

  it('returns to ready after finishing', () => {
    expect(nextState('finishing', 'finished')).toBe('ready');
  });
});
