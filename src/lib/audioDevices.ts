/**
 * Choosing which microphone the scribe records from.
 *
 * getUserMedia({ audio: true }) takes whatever the operating system calls the
 * default, which on a clinic workstation is frequently the wrong thing: a
 * webcam array pointed at the ceiling, a dock, or a headset that was unplugged
 * after the OS picked it. The clinician can hear the difference and had no way
 * to act on it.
 *
 * Kept separate from the recorder for the same reason recordingRecovery.ts is:
 * enumerateDevices and MediaStream cannot be held still in a unit test, and the
 * decisions built on top of them — which device to use, what to do when the
 * remembered one is gone, whether the preview can be trusted — can.
 */
import { inEnglish } from './uiMessages';

/** Named so uiMessageCoverage.test.ts holds these sentences to the catalog. */
const ui = inEnglish;

export interface AudioInput {
  deviceId: string;
  label: string;
}

/**
 * Where the choice is remembered.
 *
 * Per workstation rather than per clinician, and localStorage rather than the
 * profile, because the answer is a property of the room: the headset plugged
 * into this machine is the right microphone for whoever sits down at it. A
 * clinician who moves to another consulting room should get that room's
 * microphone, not the one they chose yesterday somewhere else.
 *
 * It is not PHI — a device id and nothing else — so it is deliberately absent
 * from the sign-out purge in phiStorage.ts. Clearing it at sign-out would make
 * every clinician re-choose on a shared workstation, which is the behaviour the
 * setting exists to remove.
 */
export const MIC_PREFERENCE_KEY = 'gptdoc_preferred_microphone';

/**
 * Device ids are only meaningful to the origin that obtained them and are
 * re-randomised when site data is cleared, so a remembered id can stop
 * resolving without anything being wrong.
 */
export function rememberDevice(deviceId: string | null): void {
  try {
    if (deviceId) localStorage.setItem(MIC_PREFERENCE_KEY, deviceId);
    else localStorage.removeItem(MIC_PREFERENCE_KEY);
  } catch {
    // Private windows and locked-down profiles refuse localStorage. The choice
    // then lasts for the session, which is worse than remembering it and much
    // better than failing to record.
  }
}

export function recalledDevice(): string | null {
  try {
    return localStorage.getItem(MIC_PREFERENCE_KEY);
  } catch {
    return null;
  }
}

/**
 * Audio inputs the browser will admit to.
 *
 * Before permission is granted this returns entries with empty labels — the
 * spec withholds them so a page cannot fingerprint the hardware of someone who
 * has not agreed to be recorded. That is why the picker only becomes useful
 * after the first grant, and why `describeDevice` has a fallback.
 */
export async function listAudioInputs(): Promise<AudioInput[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'audioinput')
      .map((d) => ({ deviceId: d.deviceId, label: d.label }));
  } catch {
    return [];
  }
}

/** A name to show, for a device whose label the browser is withholding. */
export function describeDevice(device: AudioInput, index: number): string {
  if (device.label) return device.label;
  if (device.deviceId === 'default') return 'System default microphone';
  return `Microphone ${index + 1}`;
}

export type DeviceResolution =
  /** Use this device; it is the one that was asked for. */
  | { deviceId: string | null; status: 'ok' }
  /**
   * The remembered device is not in the list. Fall back to the system default
   * and SAY SO — silently recording from a different microphone than the one
   * the screen names is the failure this type exists to prevent.
   */
  | { deviceId: null; status: 'remembered-device-missing'; missingId: string }
  /** Nothing to record from at all. */
  | { deviceId: null; status: 'no-devices' };

/**
 * Which device to actually open, given what was remembered and what exists.
 *
 * `deviceId: null` means "let the browser choose", which is the pre-existing
 * behaviour and the correct fallback in every degraded case: a recording from
 * the wrong microphone is recoverable, a recording that never started is not.
 */
export function resolveDevice(remembered: string | null, available: AudioInput[]): DeviceResolution {
  if (available.length === 0) return { deviceId: null, status: 'no-devices' };
  if (!remembered) return { deviceId: null, status: 'ok' };
  if (available.some((d) => d.deviceId === remembered)) {
    return { deviceId: remembered, status: 'ok' };
  }
  // Before permission has been granted, some browsers report the inputs but
  // withhold their ids as well as their labels. A remembered device is then
  // absent from a list that names nothing at all — which says nothing about
  // whether it is connected. Declaring it missing there would discard a good
  // preference on every fresh page load, so it is kept and left to
  // getUserMedia, which is the thing that actually knows.
  if (!available.some((d) => d.deviceId)) return { deviceId: remembered, status: 'ok' };
  return { deviceId: null, status: 'remembered-device-missing', missingId: remembered };
}

/**
 * The constraint for a chosen device.
 *
 * `exact` rather than `ideal` on purpose. With `ideal`, a device that has been
 * unplugged since it was chosen is silently substituted for another one and the
 * recording continues from a microphone nobody selected. `exact` fails instead,
 * which is loud, recoverable, and lets the caller say what happened —
 * "OverconstrainedError" is a far better outcome than a consultation recorded
 * from the wrong end of the room.
 */
export function constraintsFor(deviceId: string | null): MediaStreamConstraints {
  return deviceId ? { audio: { deviceId: { exact: deviceId } } } : { audio: true };
}

export type CaptureFailure =
  | 'permission-denied'
  | 'device-missing'
  | 'device-in-use'
  | 'no-devices'
  | 'unknown';

/**
 * What actually went wrong, from the DOMException getUserMedia rejects with.
 *
 * The distinction matters because the remedies are unrelated: permission is
 * fixed in the browser's site settings, a missing device by plugging it back
 * in, and a device in use by closing whatever else has it. Reporting all three
 * as "could not access the microphone" — which is what the scribe did — sends
 * the clinician to the wrong place two times in three.
 */
export function classifyCaptureFailure(error: unknown): CaptureFailure {
  const name = (error as { name?: string } | null)?.name;
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'permission-denied';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'device-missing';
    case 'NotReadableError':
    case 'AbortError':
      return 'device-in-use';
    default:
      return 'unknown';
  }
}

/** In English, as state; the hooks that hold it translate it where they hand it over. */
export function describeCaptureFailure(failure: CaptureFailure): string {
  switch (failure) {
    case 'permission-denied':
      return ui('Microphone access is blocked. Allow it for this site in your browser settings, then try again.');
    case 'device-missing':
      return ui('That microphone is no longer available. Choose another one and try again.');
    case 'device-in-use':
      return ui('The microphone is in use by another application. Close it, then try again.');
    case 'no-devices':
      return ui('No microphone was found. Connect one and try again.');
    default:
      return ui('The microphone could not be opened. Check that one is connected and not in use.');
  }
}

/**
 * Whether the browser's own speech recognition can be trusted to describe what
 * is being recorded.
 *
 * It cannot be pointed at a device. SpeechRecognition opens its own capture on
 * the system default, with no constraint parameter anywhere in the API — so
 * when the clinician has deliberately chosen a NON-default microphone, the
 * preview is transcribing a different microphone than the one being recorded.
 *
 * Words on screen that came from the laptop lid while the encounter is being
 * captured from a headset are worse than no words at all: they look like
 * evidence the recording is working. So the preview is suppressed in that case
 * and the screen says why, rather than showing a transcript of the wrong room.
 */
export function previewMatchesCapture(deviceId: string | null): boolean {
  return deviceId === null;
}
