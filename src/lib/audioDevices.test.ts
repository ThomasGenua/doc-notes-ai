// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
  classifyCaptureFailure,
  constraintsFor,
  describeCaptureFailure,
  describeDevice,
  listAudioInputs,
  MIC_PREFERENCE_KEY,
  previewMatchesCapture,
  recalledDevice,
  rememberDevice,
  resolveDevice,
  type AudioInput,
} from './audioDevices';

const HEADSET: AudioInput = { deviceId: 'headset-1', label: 'Jabra Evolve' };
const BUILT_IN: AudioInput = { deviceId: 'built-in', label: 'MacBook Pro Microphone' };

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('resolveDevice', () => {
  it('uses the remembered device when it is still present', () => {
    const resolved = resolveDevice('headset-1', [BUILT_IN, HEADSET]);
    expect(resolved).toEqual({ deviceId: 'headset-1', status: 'ok' });
  });

  it('falls back to the system default when the remembered device is gone, and says so', () => {
    // The headset was unplugged since it was chosen. Recording must still
    // start — a consultation is happening — but the caller has to be able to
    // tell the clinician, because otherwise the screen names one microphone
    // and the audio comes from another.
    const resolved = resolveDevice('headset-1', [BUILT_IN]);
    expect(resolved).toEqual({
      deviceId: null,
      status: 'remembered-device-missing',
      missingId: 'headset-1',
    });
  });

  it('keeps a remembered device when the browser is withholding ids', () => {
    // Before the first permission grant some browsers list the inputs but
    // report empty ids. The remembered device is then "absent" from a list
    // that names nothing — which is not evidence it was unplugged, and
    // forgetting it there would discard a good preference on every load.
    const anonymous = [{ deviceId: '', label: '' }, { deviceId: '', label: '' }];
    expect(resolveDevice('headset-1', anonymous)).toEqual({
      deviceId: 'headset-1',
      status: 'ok',
    });
  });

  it('lets the browser choose when nothing was remembered', () => {
    expect(resolveDevice(null, [BUILT_IN])).toEqual({ deviceId: null, status: 'ok' });
  });

  it('reports having no devices at all rather than pretending to have one', () => {
    expect(resolveDevice('headset-1', [])).toEqual({ deviceId: null, status: 'no-devices' });
    expect(resolveDevice(null, [])).toEqual({ deviceId: null, status: 'no-devices' });
  });
});

describe('constraintsFor', () => {
  it('pins the chosen device exactly, so it cannot be silently substituted', () => {
    // `ideal` would let the browser quietly hand over a different microphone
    // when the chosen one is unplugged mid-encounter. `exact` fails instead,
    // which is recoverable and can be explained.
    expect(constraintsFor('headset-1')).toEqual({ audio: { deviceId: { exact: 'headset-1' } } });
  });

  it('asks for any audio when no device is chosen', () => {
    expect(constraintsFor(null)).toEqual({ audio: true });
  });
});

describe('remembering the choice', () => {
  it('round-trips through localStorage', () => {
    rememberDevice('headset-1');
    expect(localStorage.getItem(MIC_PREFERENCE_KEY)).toBe('headset-1');
    expect(recalledDevice()).toBe('headset-1');
  });

  it('clears the preference when set to null', () => {
    rememberDevice('headset-1');
    rememberDevice(null);
    expect(recalledDevice()).toBeNull();
  });

  it('survives storage being unavailable', () => {
    // Private windows and locked-down profiles throw on access. Losing the
    // preference is acceptable; throwing on the way into a consultation is not.
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
    });
    expect(() => rememberDevice('headset-1')).not.toThrow();
    expect(recalledDevice()).toBeNull();
  });
});

describe('classifyCaptureFailure', () => {
  it('tells permission denial apart from device failure', () => {
    // The remedies are unrelated — site settings versus plugging something in
    // — so reporting both as "could not access the microphone" sends the
    // clinician to the wrong place.
    expect(classifyCaptureFailure({ name: 'NotAllowedError' })).toBe('permission-denied');
    expect(classifyCaptureFailure({ name: 'SecurityError' })).toBe('permission-denied');
    expect(classifyCaptureFailure({ name: 'NotFoundError' })).toBe('device-missing');
    expect(classifyCaptureFailure({ name: 'OverconstrainedError' })).toBe('device-missing');
    expect(classifyCaptureFailure({ name: 'NotReadableError' })).toBe('device-in-use');
    expect(classifyCaptureFailure({ name: 'AbortError' })).toBe('device-in-use');
  });

  it('falls back rather than guessing', () => {
    expect(classifyCaptureFailure({ name: 'WeirdNewError' })).toBe('unknown');
    expect(classifyCaptureFailure(null)).toBe('unknown');
    expect(classifyCaptureFailure(undefined)).toBe('unknown');
  });

  it('gives each failure its own remedy', () => {
    const messages = (
      ['permission-denied', 'device-missing', 'device-in-use', 'no-devices', 'unknown'] as const
    ).map(describeCaptureFailure);
    expect(new Set(messages).size).toBe(messages.length);
    expect(describeCaptureFailure('permission-denied')).toMatch(/browser settings/i);
    expect(describeCaptureFailure('device-in-use')).toMatch(/another application/i);
  });
});

describe('previewMatchesCapture', () => {
  it('trusts the browser preview only on the default device', () => {
    // SpeechRecognition has no device parameter — it always opens the system
    // default. On a deliberately chosen non-default microphone the preview is
    // transcribing a DIFFERENT microphone than the encounter is recorded from,
    // and words from the wrong one look like evidence the recording works.
    expect(previewMatchesCapture(null)).toBe(true);
    expect(previewMatchesCapture('headset-1')).toBe(false);
  });
});

describe('describeDevice', () => {
  it('uses the label when the browser gives one', () => {
    expect(describeDevice(HEADSET, 0)).toBe('Jabra Evolve');
  });

  it('names an unlabelled device rather than showing an empty row', () => {
    // Labels are withheld until permission has been granted at least once.
    expect(describeDevice({ deviceId: 'default', label: '' }, 0)).toBe('System default microphone');
    expect(describeDevice({ deviceId: 'abc', label: '' }, 2)).toBe('Microphone 3');
  });
});

describe('listAudioInputs', () => {
  it('returns only audio inputs', async () => {
    vi.stubGlobal('navigator', {
      mediaDevices: {
        enumerateDevices: async () => [
          { kind: 'audioinput', deviceId: 'a', label: 'Mic A' },
          { kind: 'videoinput', deviceId: 'cam', label: 'Camera' },
          { kind: 'audiooutput', deviceId: 'spk', label: 'Speakers' },
        ],
      },
    });
    expect(await listAudioInputs()).toEqual([{ deviceId: 'a', label: 'Mic A' }]);
  });

  it('returns nothing rather than throwing where the API is absent', async () => {
    vi.stubGlobal('navigator', {});
    expect(await listAudioInputs()).toEqual([]);
  });

  it('returns nothing when enumeration itself fails', async () => {
    vi.stubGlobal('navigator', {
      mediaDevices: { enumerateDevices: async () => { throw new Error('nope'); } },
    });
    expect(await listAudioInputs()).toEqual([]);
  });
});
