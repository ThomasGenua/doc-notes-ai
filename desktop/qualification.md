# Desktop qualification — development only

The signed-release and verified-update gate is implemented, but no certificates, Apple notarization account, update host or device qualification evidence has been provided, so no public release or automatic update channel is enabled here. Live Canadian EMR filing remains disabled. This checklist does not establish Ontario qualification, PHIPA compliance or clinical accuracy.

## Reproducible evidence on each target

Use synthetic patients and conversations only. Record the source commit, artifact SHA-256, app version, OS build, CPU architecture, headset, call provider, selected capture source, tester and date. Keep screenshots/traces in a restricted evidence folder, never patient data or credentials in Git. Repeat separately on supported Windows and macOS hardware; do not substitute cross-platform unit tests.

| Scenario | Required observation |
| --- | --- |
| Launch and permissions | Clean install; microphone permission accept/reject; system-audio permission accept/reject; no camera access |
| Join call | Cancel opens nothing; expected HTTPS origin opens externally; app navigation remains contained; lock/account switch cancels pending confirmation |
| Local audio check | Both independent meters respond; silence is not a failure assertion; after 30 seconds, cancellation, lock or navigation all tracks stop; no API/audio/vault writes |
| Record and pause | Both speakers audible, no doubled/echoed voices, no stored video; participant consent; source selection repeated after pause |
| Device loss | Bluetooth disconnect, muted mic, stopped sharing and call termination are visible; no silent claim of complete audio |
| Offline/crash | Network loss before/after flush; forced close; unflushed-tail warning; restart with correct account; encrypted segments remain visit-bound |
| Recovery | Missing part blocks; empty parts flagged; exact original appointment/walk-in ID; save acknowledgement lost; reload; duplicate import refused; other account/visit refused |
| Storage | Disk full, locked OS key, corrupt ciphertext, TTL across restart and failed deletion are visible without plaintext fallback |
| Downloads | PDF preview and approved export; interrupted download; explicit same-copy retry matches archived bytes |
| Lifecycle | Sleep/lock, suspend/resume, sign-out, account switch and shutdown during recording; no hidden active input after stop |

## Desktop EMR targets

Field dictation writes only into a target listed in `desktop/field-targets.cjs`.
A `verified: false` entry means the process/bundle name is an **unverified
placeholder**: it has not been observed on a real clinic install and must not be
quoted as fact. An unknown window, a populated field, a password control or a
missing focused text input is refused; nothing is typed and the reviewed text is
left for manual copy.

| Target | Process / bundle | Status | Must be true before enabling | Manual test on a real install |
| --- | --- | --- | --- | --- |
| Windows Notepad | `notepad.exe` | Verified development target | `development: true`, built helper, `GPTDOC_FIELD_DICTATION_DEV=1` | Existing synthetic checklist below |
| macOS TextEdit | `com.apple.TextEdit` | Verified development target | As Notepad, plus macOS Accessibility approval for the tested helper | Existing synthetic checklist below |
| PS Suite | `pssuite.exe` — **placeholder, unverified** | `verified: false` | Confirm the real executable; extend the native helper's explicit allowlist; `GPTDOC_FIELD_DICTATION_DEV=1`; `fieldDictation.enabled=true`; `fieldDictation.targets.pssuite=true` | 1. Synthetic patient, empty note field. 2. Confirm the foreground title and process with Task Manager/Process Explorer. 3. Arm, focus, F8 then F9. 4. Confirm text lands only in the intended empty field, never a chart lookup, password or multi-patient window. 5. Change focus or patient mid-transfer and confirm refusal. |
| Accuro | `accuro.exe` — **placeholder, unverified** | `verified: false` | As PS Suite, with `fieldDictation.targets.accuro=true` | As PS Suite, on a real Accuro install. |

This has **not** been tested on PS Suite or Accuro. The shipped native helpers
(`desktop/native/field-win.cs`, `desktop/native/field-mac.swift`) still accept
only Notepad and TextEdit; setting a config flag does not by itself add EMR
insertion. Do not claim EMR support, and do not mark a row verified, until the
manual test above is recorded with the OS, EMR version and a synthetic patient.

## Signing, notarization and the verified-update gate

The packaging gate is implemented; the certificates, the Apple account and the update host are not. `npm run package:windows` / `package:mac` stay unsigned development builds. Only `npm run package:release:windows` / `package:release:mac` sign and configure updates, and they **fail** (never warn) when a prerequisite is absent, naming the missing variable.

Prerequisites, held on the release machine only and never committed:

1. Windows OV or EV code-signing certificate with its private key: `GPTDOC_WINDOWS_CERTIFICATE_FILE` (path to the `.pfx`) or `GPTDOC_WINDOWS_CERTIFICATE_SUBJECT` (exact subject in the certificate store), plus `CSC_KEY_PASSWORD`. A publicly trusted CA certificate is required; a self-signed certificate is not a release identity.
2. Apple Developer Program membership and a Developer ID Application certificate: `GPTDOC_APPLE_IDENTITY` (or `CSC_LINK` plus `CSC_KEY_PASSWORD`). Notarization needs `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and the 10-character `APPLE_TEAM_ID`.
3. An approved HTTPS update host that will serve `latest.yml` (Windows) or `latest-mac.yml` (macOS), the installers and the `.blockmap` files, supplied in `GPTDOC_UPDATE_FEED`.
4. A release `config.json` with `development: false`, real HTTPS app/API URLs and the same `updateUrl`, supplied in `GPTDOC_DESKTOP_CONFIG`. The committed `config.json` is development-only and release-check rejects it.
5. The real product identity in `desktop/package.json`: `build.appId` and `build.productName` are currently the development values (`ca.gptdoc.desktop.dev`, "GPTDoc Development"). Change them in a reviewed commit before the first public release; the gate does not rewrite them.

What the gate proves on each target OS, and refuses otherwise:

- The artifact exists in the packaging output and, on Windows, `signtool verify /pa` reports a valid Authenticode signature; on macOS, `codesign --verify --deep --strict` and `spctl -a -vv` accept the `.app`, and a `.dmg` is present.
- `latest.yml` / `latest-mac.yml` exists and every sha512 it records includes the artifact's sha512. A mismatch, a missing metadata file or a missing `.blockmap` fails.
- The artifact's own reported version and the metadata version equal `package.json`.
- The packaged configuration is not `development` and contains no `localhost`/`127.0.0.1`/`[::1]` URL.
- `GPTDOC_DESKTOP_QUALIFICATION_REFERENCE` and `GPTDOC_SIGNING_ATTESTATION_REFERENCE` point at independently reviewed evidence.
- A non-Windows/non-macOS host returns `platform-skip` with a non-zero exit; a skip is never a pass.

The updater (`desktop/updater.cjs`, policy in `desktop/policy.cjs`) is enabled only in a packaged build with an HTTPS feed. It checks on launch and every six hours, refuses an equal or lower version, downloads in the background, asks before restarting, refuses to restart during a recording, and relies on electron-updater plus the OS for signature verification. It sends no telemetry and no patient identifiers, and it does not roll back, select a channel or re-download and compare the feed's bytes.

Human checklist before the first real publish:

1. Build and gate on Windows and on a Mac, as separate runs. Keep the gate's JSON output and artifact hashes with the tester, date, OS build and architecture.
2. `npm run check:signature -- <artifact> <thumbprint or team id>` with an identity confirmed out of band (not from the same machine that signed).
3. Clean install and upgrade under a non-admin clinic account; confirm the installer publisher name and that macOS Gatekeeper accepts the stapled notarization without disabling protections.
4. Point a test client at a staging feed and confirm: a higher version is offered and installs after approval; an equal or lower version is refused; an unsigned or wrong-publisher artifact is refused by the OS; a tampered artifact fails electron-updater's checksum; an interrupted download retries; an offline launch still starts; a revoked certificate is refused.
5. Confirm the updater never restarts during a recording and sends no patient or visit identifier.
6. Only then upload the artifacts and metadata to the approved host. Publishing is a human step; no script in this repository uploads or publishes.

Still not implemented here: rollback for a bad release, staged/managed clinic rollout, a second channel, and independent verification that the feed serves the exact bytes the gate checked. Keep `check:release` blocking until those, plus target-platform evidence and independent security/privacy review, are actually complete. No environment string is a substitute for those results.

Primary references: [Electron security](https://www.electronjs.org/docs/latest/tutorial/security), [code signing](https://www.electronjs.org/docs/latest/tutorial/code-signing), [updater platform requirements](https://www.electronjs.org/docs/latest/api/auto-updater), [electron-builder code signing](https://www.electron.build/code-signing).
