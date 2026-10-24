# Ambient scribe: microphone and recording controls — manual test matrix

Everything in this repository's automated suites runs against a **simulated**
microphone: a fake `MediaStream`, a fake `AudioContext`, and in the browser
tests Chromium's `--use-fake-device-for-media-stream` tone generator. Those
prove the application's logic. They cannot prove that a particular headset
works, because there is no hardware in the loop anywhere.

This matrix is the part that needs hands and a real device. It is written to be
filled in per release, and the distinction between the two kinds of check is
kept explicit throughout so that a green automated run is never mistaken for
hardware validation.

## What is already covered automatically

Do not re-do these by hand; they run on every change.

| Behaviour | Where | Kind |
|---|---|---|
| Chosen device is the one passed to `getUserMedia` | `src/lib/audioDevices.test.ts`, `src/hooks/useVoiceDictationRecording.test.tsx` | simulated |
| Remembered device missing → falls back and says so | `src/lib/audioDevices.test.ts` | simulated |
| Permission denial vs missing device vs device in use | `src/lib/audioDevices.test.ts`, `src/hooks/useMicrophoneTest.test.tsx` | simulated |
| Pause releases the microphone; nothing captured while paused | `src/hooks/useVoiceDictationRecording.test.tsx` | simulated |
| Resume appends in order, no duplicate segments | `src/hooks/useVoiceDictationRecording.test.tsx` | simulated |
| Finishing from paused and from interrupted | `src/lib/recordingState.test.ts`, `src/hooks/useVoiceDictationRecording.test.tsx` | simulated |
| Disconnect → interrupted, explicit resume required | `src/hooks/useVoiceDictationRecording.test.tsx` | simulated |
| Rapid repeated clicks; stale `getUserMedia` replies | `src/lib/recordingState.test.ts`, `src/hooks/useVoiceDictationRecording.test.tsx` | simulated |
| Patient stays locked while paused | `src/components/medical/VoiceNoteGenerator.test.tsx` | simulated |
| "Recording" shown in exactly one state | `src/lib/recordingState.test.ts`, `src/components/medical/VoiceNoteGenerator.test.tsx` | simulated |
| Test microphone never uploads; releases on stop and on unmount | `src/hooks/useMicrophoneTest.test.tsx` | simulated |
| Short-field dictation still asks for `{ audio: true }` | `src/hooks/useVoiceDictationRecording.test.tsx` | simulated |
| Select → record → pause → resume → finish → transcript | `e2e/scribe.spec.ts` | simulated device, real browser |

## Screenshots from the automated run

Captured by `e2e/scribe.spec.ts` with `E2E_SCREENSHOT_DIR` set, against
Chromium's synthetic audio device.

| | |
|---|---|
| ![Microphone setup](screenshots/scribe-recording/1-microphone-setup.png) | ![Input test](screenshots/scribe-recording/2-microphone-test.png) |
| Choosing the input, before the encounter starts | The local level meter, with copy that does not overclaim |
| ![Recording](screenshots/scribe-recording/3-recording.png) | ![Paused](screenshots/scribe-recording/4-paused.png) |
| The one state that may say "Recording" | Paused: capture stopped, audio kept, patient still fixed |

## What only hardware can settle

Record the result, the browser build and the device. An empty cell is not a
pass; leave it empty rather than assuming.

### A. Device selection

| # | Check | Expected | Chrome | Edge | Safari | Firefox |
|---|---|---|---|---|---|---|
| A1 | With two inputs connected, pick the non-default one and record | Transcript reflects the chosen microphone (speak only into it) | | | | |
| A2 | Reload the page | The same device is still selected | | | | |
| A3 | Sign out and back in | The device is still selected (it is a property of the workstation) | | | | |
| A4 | Unplug the chosen device, reload | Falls back to default **and** shows the "no longer connected" warning | | | | |
| A5 | Select a device before ever granting permission | Devices may be unlabelled ("Microphone 2"); selecting still works after the first grant | | | | |
| A6 | Choose a non-default microphone and start recording | Live-preview words are absent and the screen explains why | | | | |

### B. Test microphone

| # | Check | Expected | Chrome | Edge | Safari | Firefox |
|---|---|---|---|---|---|---|
| B1 | Press Test, speak | Meter moves; browser recording indicator lights | | | | |
| B2 | Press Stop test | Meter stops; **browser recording indicator goes out** | | | | |
| B3 | Press Test, then navigate away without stopping | Indicator goes out | | | | |
| B4 | Test with the device muted at the OS | "No sound is reaching this microphone" after a few seconds | | | | |
| B5 | Test while another app holds the device exclusively | "in use by another application" | | | | |
| B6 | Deny the permission prompt | "blocked … browser settings", not a generic failure | | | | |
| B7 | Test, then start an encounter | Recording works; the test did not leave the device held | | | | |

### C. Pause and resume

| # | Check | Expected | Chrome | Edge | Safari | Firefox |
|---|---|---|---|---|---|---|
| C1 | Record 30s, Pause | Indicator goes out; "Paused — not recording" | | | | |
| C2 | Speak while paused, then Resume and finish | The words spoken while paused are **absent** from the transcript | | | | |
| C3 | Compare captured vs elapsed after a 1-minute pause | Captured excludes the pause; elapsed includes it | | | | |
| C4 | Pause, then Finish without resuming | Transcript covers everything before the pause | | | | |
| C5 | Pause, unplug the device, Resume | Clear failure; encounter stays paused and is still finishable | | | | |
| C6 | Pause, change the microphone, Resume, finish | Second half recorded from the new device; nothing lost or duplicated | | | | |
| C7 | Pause/resume three times in one encounter | Transcript is in order with no repeated passages | | | | |
| C8 | Try to change the patient while paused | Refused | | | | |

### D. Interruptions

| # | Check | Expected | Chrome | Edge | Safari | Firefox |
|---|---|---|---|---|---|---|
| D1 | Unplug a USB headset mid-recording | "Recording" disappears; interruption explained; audio so far reported as kept | | | | |
| D2 | Revoke microphone permission from the address bar mid-recording | Same, and does not resume by itself | | | | |
| D3 | Take a phone call (iOS) mid-recording | Capture stops and is reported rather than silently continuing | | | | |
| D4 | Lock the screen / background the tab for 2 minutes | Either capture continues, or it stops **and says so** — never "Recording" with nothing arriving | | | | |
| D5 | After any of the above, press Resume | Same encounter, same patient; earlier audio still present in the final transcript | | | | |
| D6 | Sit in a genuinely quiet room for 30s | Low-input **warning** only; still recording; nothing discarded | | | | |
| D7 | Switch the OS default output/input mid-recording | Recording continues from the device that was chosen | | | | |

### E. Recovery and identity

| # | Check | Expected | Chrome | Edge | Safari | Firefox |
|---|---|---|---|---|---|---|
| E1 | Kill the tab mid-encounter, reopen | Recovery offers the encounter, against the right patient | | | | |
| E2 | Pause, kill the tab, reopen | Same — the pause flushed the tail | | | | |
| E3 | Break the network, record, restore it | Durable-storage failure shown **separately** from any microphone error | | | | |
| E4 | Retry after a failed transcription | No duplicate segments; no second transcription of the same audio | | | | |
| E5 | Finish while a periodic recovery upload is stalled; allow it to complete | Microphone releases immediately; finishing waits for that upload and then the final tail; new capture/attachment cannot overtake it | | | | |
| E6 | Fail a recovery upload, resume recording, then retry | The failed batch is retried unchanged; newer audio is saved after it without gaps or overlap | | | | |
| E7 | Allow the audio upload but fail its database link; retry without reloading | Retry writes the same object key, with no second audio upload; successful recovery survives a subsequent reload | | | | |
| E8 | Finish with recovery saving unavailable but transcription successful | Warning remains visible; Retry recovery save is offered; tab-close warning remains until saved, attached, or explicitly cleared | | | | |

### F. Devices worth covering

At least one of each per release; note the exact model.

- [ ] Built-in laptop microphone (the fallback everyone actually uses)
- [ ] USB headset (the recommended clinic setup)
- [ ] Bluetooth headset (worst case: switches profile, drops, re-pairs)
- [ ] Conference-room / dock array microphone
- [ ] Phone or tablet built-in microphone

## Known browser limitations

These are properties of the browsers, not defects to be filed:

- **The live preview cannot follow the device.** `SpeechRecognition` takes no
  device parameter and always opens the system default, so on a deliberately
  chosen non-default microphone the preview would be transcribing different
  audio from the recording. It is suppressed there and the screen says why.
  Recording and transcription are unaffected.
- **Firefox has no `SpeechRecognition`**, so there is no live preview at all.
  Server transcription is the authoritative path everywhere and is unaffected.
- **Device labels are withheld until permission has been granted once.** Before
  that the picker shows "Microphone 2" and similar. Running the test once fixes
  it for that origin.
- **Device ids are per-origin and are re-randomised when site data is cleared**,
  so a remembered choice can stop resolving without anything being wrong. That
  is A4's warning path.
- **Safari on iOS suspends audio capture** for calls, Siri and sometimes
  backgrounding. This is detected and reported as an interruption; it is not
  something the page can prevent.
- **Capture now prefers `AudioWorklet`**, with `ScriptProcessorNode` only as a
  compatibility path when the worklet API is absent. A missing/blocked worklet
  asset fails capture rather than silently downgrading. Serve
  `/audio/pcm-capture.worklet.js` with the frontend (including under a base path).
  Automated tests cover fractional resampling over 30 simulated minutes at
  44.1/48 kHz, bounded chunk packing, immutable upload snapshots and teardown.
  These are not headset, Safari, mobile-background or transcription-quality
  qualification. The device/browser matrix above still requires witnessed runs.
- **Pause releases the microphone before awaiting storage.** A stalled upload
  must not capture conversation after Pause. A rejected storage callback leaves
  the samples available for retry, and an old encounter's upload receipt cannot
  advance the durability pointer of a newly started encounter.
- **Finish joins the recovery queue.** Recovery retries keep an immutable
  batch boundary, and stopping drains any remaining tail after an in-flight
  write. A failed final save stays retryable in memory. Pointer-write retries
  reuse a known uploaded key, but closing the tab before that write succeeds
  still requires the future server upload ledger; this is not a crash-proof
  storage or exactly-once guarantee. See
  [recording-flush-qualification.md](./recording-flush-qualification.md).
