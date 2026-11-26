// The single place that says which focused window field dictation may ever
// write into. A renderer cannot add a target here, and an unknown process is
// always refused rather than typed into.
//
// PS Suite and Accuro process names are PLACEHOLDERS. Nobody has observed them
// on a real clinic install, so they carry `verified: false`. That single field
// is the declaration of uncertainty; do not read the name as fact and do not
// flip it without the evidence listed in desktop/qualification.md.
const TARGETS = Object.freeze([
  Object.freeze({ id: 'notepad', platform: 'win32', processName: 'notepad.exe', verified: true }),
  Object.freeze({ id: 'textedit', platform: 'darwin', bundle: 'com.apple.TextEdit', verified: true }),
  Object.freeze({ id: 'pssuite', platform: 'win32', processName: 'pssuite.exe', verified: false }),
  Object.freeze({ id: 'accuro', platform: 'win32', processName: 'accuro.exe', verified: false }),
]);

const OFF = Object.freeze({ enabled: false, targets: Object.freeze({}) });

function entryFor({ platform, processName } = {}) {
  return TARGETS.find(target => target.platform === platform &&
    (target.processName ? target.processName === processName : target.bundle === processName)) || null;
}

// Pure policy decision for one already-identified foreground window.
//
// `focusedIsTextInput` means the native helper has proved the focused element is
// an enabled, writable text input and that its field is empty. Empty-field is
// therefore required for every target, not just Notepad: there is no branch
// here that skips it.
//
// The second argument keeps the required four-key input shape while carrying
// the opt-in switches. `verified: false` targets are allowed only when the
// development flag is on AND the config explicitly enables both the feature and
// that exact target.
function classifyTarget(input, policy = {}) {
  const { windowTitle, focusedIsTextInput } = input || {};
  const entry = entryFor(input);
  if (!entry) return { target: null, allowed: false, reason: 'unknown-target' };
  if (focusedIsTextInput !== true) return { target: entry.id, allowed: false, reason: 'no-text-input' };
  if (typeof windowTitle !== 'string' || windowTitle.trim() === '') return { target: entry.id, allowed: false, reason: 'no-window-title' };
  if (entry.verified) return { target: entry.id, allowed: true, reason: 'allowed' };
  const config = policy.config || OFF;
  const enabled = policy.devFlag === true && config.enabled === true &&
    Boolean(config.targets) && config.targets[entry.id] === true;
  return { target: entry.id, allowed: enabled, reason: enabled ? 'allowed' : 'not-enabled' };
}

function targetById(id) {
  return TARGETS.find(target => target.id === id) || null;
}

// The shipped native helpers report a fixed label. Map it back to the registry
// so the gate never trusts a free-form string.
function targetForLabel(label) {
  if (label === 'Windows Notepad') return 'notepad';
  if (label === 'macOS TextEdit') return 'textedit';
  return null;
}

// Shared availability rule. Invalid field-dictation config disables the whole
// feature instead of throwing at startup; verified Notepad/TextEdit behaviour is
// otherwise unchanged (development mode + explicit environment flag + helper).
function fieldDictationAvailable({ development, fieldDictation, devFlag, helperExists }) {
  return development === true && devFlag === true && helperExists === true &&
    (!fieldDictation || fieldDictation.valid !== false);
}

module.exports = { TARGETS, classifyTarget, targetById, targetForLabel, fieldDictationAvailable };
