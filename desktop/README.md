# Desktop development client and telehealth capture

Development only: use synthetic encounters. No signed public release, Ontario qualification, clinical pilot authorization or live EMR filing is implied.

## Build and run

Use Node 22+ and the repository's normal local API/database setup. From the repository root, run `npm ci`, then in `desktop/` run `npm ci`. The Electron install downloads its pinned runtime. Do not enable signing or enter credentials for these builds.

The default `config.json` uses a bundled frontend at `http://localhost:17683/app` and the API at `http://localhost:8080`. Add `http://localhost:17683` to the API's **development** `CORS_ORIGINS`, alongside any existing development origins. Restart that local API. Do not change a production deployment for this test.

From `desktop/`:

```sh
npm test
npm run test:smoke
npm run package:dev
```

The build compiles the existing React interface with the configured API URL, then packages it with Electron. Windows output is `release/win-unpacked/GPTDoc Development.exe`; keep the entire folder together. The executable is intentionally unsigned. `npm run package:windows` prepares an unsigned NSIS development installer; it may download builder tooling. `npm run package:mac` must run on a Mac and prepares an unsigned DMG for that machine's architecture. macOS minimum is 14.2 for the system-audio path. Do not disable Gatekeeper, SmartScreen or organizational security controls to distribute it.

Development builds never sign, never read a signing secret, never configure an update feed and never publish. A signed build is a separate, explicit command (`npm run package:release:windows` / `package:release:mac`) that refuses to run without every credential listed under [Signed release builds](#signed-release-builds-and-the-release-gate).

`npm start` runs the development Electron shell against the previously built root `dist/`. For frontend hot reload, set `serveBundledUi` false and point `appUrl` at the local Vite origin. A remotely served UI must use HTTPS. The configured API must match the frontend build; unlocking refuses a mismatch. A busy bundled-UI port fails startup instead of loading whichever process occupies it.

The local static server serves public application assets only, binds to loopback, checks Host, denies writes and path escape, and cannot serve the recovery vault. It is not a replacement API. Sign-in and patient selection still require the API.

## Telehealth recording

1. Select the patient and record the usual AI-processing consent online.
2. Choose **Telehealth — microphone and call audio**. Confirm AI-recording consent with every participant; video-visit consent alone is insufficient.
3. Use headphones, close unrelated calls and silence notifications.
4. Click Record. In Chrome/Edge, select a call tab and enable **Share audio**. Available audio sources depend on the browser and operating system. The desktop app instead requests explicit native confirmation before system-audio loopback capture; system audio may include other applications.
5. Check both source meters while each participant speaks. Fifteen seconds without sound raises a source-specific warning, which can also mean normal silence. Missing/ended shared audio refuses startup. An ended or muted shared track pauses capture. Resume requires sharing again.

The capture graph uses audio tracks only and mixes them to the existing mono transcription pipeline. The display API also returns a video track, but the app never reads, encodes, stores or uploads video frames. No video recording, meeting bot, video-call hosting, speaker-identity guarantee, or automatic chart filing is added.

macOS requires microphone and screen/system-audio permissions; the package includes usage descriptions. Permission denial may appear as an already-ended audio track and is checked. Changing permissions can require restarting the app. Real headset, OS, call-platform and permission-recovery tests remain required; simulated tests are not hardware qualification.

## Offline capture and recovery boundaries

- Sign in and confirm the selected patient's consent online first. The open desktop app can then capture through a network outage. Fresh offline login, offline patient discovery, on-device transcription and on-device note generation are not supported.
- Native recovery is separate from the browser's server recovery mechanism. About every 30 seconds, immutable PCM batches are written to an AES-256-GCM vault. Its master key is protected by Windows DPAPI or macOS Keychain via Electron `safeStorage`; unavailable OS encryption fails closed. There is no plaintext-audio fallback.
- Each write checks the originating account, patient and recording identity. Account-specific authenticated encryption prevents copying ciphertext to another account. Retries reuse stable segment IDs; conflicting retries are refused. Audio and patient metadata are encrypted. Vault files live under the application's OS user-data directory, not the project or web cache.
- The per-account audio quota is 256 MiB (encrypted/base64 disk usage is larger). All segments of a recording expire together, 24 hours after its first stored segment. Expiry runs on access, every minute while open, and on the next launch. A powered-off device cannot delete files until it runs again; this is not remote wipe or guaranteed physical secure erasure from SSDs/backups.
- A crash can lose the unflushed tail. A failed disk/key/quota write is visible and leaves the existing in-memory retry buffer intact. Screen lock/suspend immediately pauses capture and locks recovery; the tail cannot be committed while locked and must be retried after online unlock. Do not assume an entire visit was saved because earlier parts exist.
- The UI is hidden while recovery is locked. Sign-out, full navigation, renderer failure, screen lock and suspend invalidate the native session. Native verification must be renewed online after at most eight hours without successful re-verification. Login tokens are not written by the native bridge; its Chromium partition is memory-only.
- New recordings carry the **original workspace and appointment IDs**, including a reserved workspace ID for offline walk-ins. After reconnecting, use the original empty visit and confirm consent before **Transcribe for review**. A missing server draft can be created using its original ID, never assigned a new visit identity during import. Legacy recordings without a visit binding remain visible for deletion, but automatic import is refused. Missing or failed parts block import; parts returning no speech are identified; the selected encounter language is passed to transcription.
- Explicitly importing reviewed text commits the draft and a recording receipt in one server transaction. Lost acknowledgements retry the same immutable request; receipts survive reload and workspace closure, and RLS isolates accounts. An existing nonempty or closed visit, changed recording identity, another appointment, or a previously imported source is refused. This is duplicate prevention for the **draft import**, not exactly-once AI transcription: transcription requests can still be repeated after failure. It never automatically attaches, signs or files an EMR note. Audio remains subject to its existing local TTL.
- Use **Start another visit** to release a current capture's recovery group before recovering or deleting it. After verifying the note was saved, encrypted source audio can be explicitly deleted; deletion failures are shown. Otherwise the local expiry applies. There is no background cloud replication of this native queue.

OS full-disk encryption, managed accounts, endpoint security and clinical privacy review are still needed. DPAPI does not protect against a malicious process running as the same OS user, and neither the vault nor memory-only cookies protects a compromised logged-in session, memory dumps or OS swap. Synthetic tests do not establish production security assurance.

## Shortcuts and release limits

Ctrl/Cmd+Shift+Space brings the app forward and focuses the recording controls in an already-open scribe; it does not navigate to the scribe. It never starts recording; use the on-screen controls to start and finish a consented, patient-bound recording. After transcription, review the transcript and choose **Copy transcript for another app**, then switch to the intended field and paste manually. Copying is explicit and can expose patient text to other apps or clipboard managers. The desktop client does not monitor the active window, paste automatically, or inject text into another application. Global shortcut registration can be unavailable when another program has claimed it.

Automatic updates are off unless the packaged app was built with an approved HTTPS feed. The updater checks on launch and every six hours, refuses a version that is not newer, downloads in the background and asks before restarting; it never installs while a recording is active. See [Signed release builds](#signed-release-builds-and-the-release-gate). `npm run check:release` still fails on this checkout by design: the committed `config.json` is a development configuration, no artifact exists and no signing evidence is recorded. Development packaging explicitly disables signing and publishing. Do not publish these artifacts as a clinical product.

**Join call** uses a narrow, authenticated main-frame bridge. It accepts HTTPS links without credentials, shows the canonical destination origin in a cancel-default native confirmation, and opens the external browser only if the same native account/epoch remains unlocked. Meeting tokens are not printed in the dialog. Arbitrary new windows, in-app redirects to other origins, subframes and custom schemes remain denied. The external browser/site controls subsequent redirects; this is not a vendor-approved-domain registry.

**Test both audio sources** is a separate, consented 30-second local check. It meters the chosen microphone and shared call audio without recording, saving, transcribing, playing back or uploading audio. Cancellation, late permissions, source termination, device change, recording start, lock and unmount release its streams. Silent input is not labelled a broken connection. Recording requires its own consent and a fresh source selection.

`npm run check:signature -- <artifact> <expected-identity>` is a read-only preparation tool for future signed artifacts. On Windows supply the independently verified certificate thumbprint; it requires a valid Authenticode signature and timestamp. On macOS supply the Apple Team ID for a signed `.app`; it checks codesign's designated requirement, Gatekeeper and stapled notarization. Unit tests use injected command outputs; they are **not** evidence that a release was signed. See [qualification checklist](qualification.md).

Still outstanding: the certificates and notarization account, a live update feed proven on real hardware, rollback for a bad release, Windows/macOS physical-device qualification including clipboard behavior, native iOS/Android clients, automatic durable cross-device audio synchronization, native OS-level text injection, and human-reviewed translations of the new development-only copy. Existing web/PWA behavior is unchanged; it is not an offline PHI store. Live Canadian EMR filing remains disabled pending a specific approved vendor sandbox/API contract.

## Signed release builds and the release gate

The gate is implemented; the certificates and the Apple account are not. Nothing in this repository contains a signing key, a password, notarization credentials or a real update feed.

Prerequisites, held only on the release machine:

| Requirement | Where it comes from |
| --- | --- |
| Windows OV or EV code-signing certificate with its private key, plus its password | Commercial CA; import it into the Windows certificate store or point at the `.pfx` |
| Apple Developer Program membership and a Developer ID Application certificate in the login keychain (or a `.p12` supplied in `CSC_LINK`) | Apple Developer portal |
| Apple ID, app-specific password and 10-character team identifier | Apple ID account page and the developer portal |
| Approved HTTPS update host serving `latest*.yml`, the artifacts and the blockmaps | Clinic IT / release operations |
| Release `config.json` with `development: false`, real HTTPS app/API URLs and the same `updateUrl` | Release owner; never committed |

Commands on the machine that holds the certificates, run inside `desktop/`:

```sh
npm ci
export GPTDOC_DESKTOP_CONFIG=/secure/path/release-config.json
export GPTDOC_UPDATE_FEED=https://updates.example.test/gptdoc/
# Windows
export GPTDOC_WINDOWS_CERTIFICATE_FILE=/secure/path/code-signing.pfx   # or GPTDOC_WINDOWS_CERTIFICATE_SUBJECT
export CSC_KEY_PASSWORD=...
npm run package:release:windows
# macOS
export GPTDOC_APPLE_IDENTITY="Developer ID Application: ... (ABCDEFGHIJ)"  # or CSC_LINK plus CSC_KEY_PASSWORD
export APPLE_ID=... APPLE_APP_SPECIFIC_PASSWORD=... APPLE_TEAM_ID=ABCDEFGHIJ
npm run package:release:mac
npm run check:release
```

PowerShell equivalent: `$env:NAME = 'value'`, and use `npm.cmd` because a locked-down execution policy blocks `npm.ps1`. Windows builds on Windows, macOS builds on a Mac; either script refuses the wrong host.

What the build does:

- Windows: `win.signingHashAlgorithms: ['sha256']`, the certificate from `GPTDOC_WINDOWS_CERTIFICATE_FILE` or `GPTDOC_WINDOWS_CERTIFICATE_SUBJECT`, the password from `CSC_KEY_PASSWORD`, `signAndEditExecutable: true` and `forceCodeSigning: true`. electron-builder signs the executable and the NSIS installer, then writes `latest.yml` and `.blockmap` files into `desktop/release/`.
- macOS: `hardenedRuntime: true`, `entitlements.mac.plist` (microphone, outbound network, and Chromium's V8 JIT requirement), Developer ID signing, `dmg` plus `zip` targets, and notarization from `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`. electron-builder writes `latest-mac.yml` and its `.blockmap`.
- Both: `publish: { provider: 'generic', url: GPTDOC_UPDATE_FEED }` with no credentials in the repository, and `--publish never`: the script writes metadata beside the artifacts and uploads nothing.

`npm run check:release` refuses the build unless, on that host: the artifact exists; Windows `signtool verify /pa` succeeds (macOS `codesign --verify --deep --strict` and `spctl -a -vv` succeed); `latest.yml` / `latest-mac.yml` exists and its sha512 matches the artifact; the artifact and the metadata report the `package.json` version; a `.blockmap` exists; `config.json` is not `development` and contains no localhost URL; and both evidence references are set. It reads the release config from `GPTDOC_DESKTOP_CONFIG` when that is set, otherwise the committed development file, so it fails on a development checkout. A non-Windows/non-macOS host is reported as `platform-skip` and still fails, never passes. The gate is read-only and never signs, uploads or publishes.

What the updater does and does not do:

- Initializes only in a packaged build with a configured feed (`GPTDOC_UPDATE_FEED`, else the release `config.json`'s `updateUrl`). Development builds, and any feed that is not HTTPS, stay off.
- Checks on launch and every six hours, refuses a candidate that is not strictly newer, downloads in the background and asks before restarting. It never restarts while a recording is active; the update waits for the person.
- Relies on electron-updater and the operating system for signature verification. It implements no cryptography of its own, sends no telemetry, and puts no patient or visit identifier in an update request. A failed check or download is silent and leaves the running app alone.
- Does not roll back a broken release, select a channel, or prove that the feed serves the bytes this gate checked. Those remain release-operator duties.

Release checklist for the person holding the certificates:

1. Confirm the release `config.json` is non-development, HTTPS-only, points at the approved feed, and lives outside Git. Confirm `build.appId` and `build.productName` in `desktop/package.json` are the real product identity: the committed `ca.gptdoc.desktop.dev` / "GPTDoc Development" values are development identities and the gate does not rewrite them.
2. `npm ci` in `desktop/`, then `npm test`.
3. Build on each target OS. A missing variable fails the build and names it; there is no warning-and-continue path.
4. `npm run check:release` exits 0. Keep its JSON output and the artifact hashes in the restricted evidence folder.
5. `npm run check:signature -- <artifact> <independently confirmed thumbprint or team id>` confirms the publisher identity out of band.
6. Clean-install as a non-admin clinic account. Launch it, record and stop a synthetic encounter, then let the updater see a higher version; confirm the restart prompt, that an equal or lower version is refused, and that a recording blocks the restart.
7. Upload the artifacts, `latest*.yml` and blockmaps to the approved host. Publishing is a human step and is not performed by any script here.

## Validation matrix before any pilot

Use synthetic conversations only. For Windows and macOS separately, record the app build, OS version, headset, call platform and permission state. Cover both speakers, tab/system capture, mute/unmute, call termination, Share cancellation, no-audio selection, mic rejection, Bluetooth disconnect/reconnect, pause/resume, sleep/lock, account switch, network loss before/after a flush, disk full, corrupt vault, expiry after restart, recovery with missing/empty parts, and duplicate-import avoidance. Verify no video files or plaintext audio/metadata reach disk and that a cleanly attached note retains the intended patient identity.

`npm test` covers the recovery vault, loopback serving, the updater's version/feed policy and the release gate's checksum refusal; it uses fixtures and never needs a certificate or a real installer. `npm run test:smoke` launches a hidden isolated Electron instance with a synthetic local auth server, checks the real preload/sandbox/OS encryption and navigation containment, and removes its synthetic temporary profile. It does not access a microphone or inference provider. The root frontend tests cover source acquisition, mixing, recorder lifecycle and recovery review. macOS results must be captured on a Mac; Windows results cannot substitute.

## Reviewed field-dictation pilot

For the optional Notepad/TextEdit workflow, native helper compilation and synthetic device checklist, see [Clinic workflows](../docs/clinic-workflows.md#desktop-field-dictation--synthetic-qualification-only). It is disabled by default, not a live EMR integration, and does not share the clipboard.
