# Desktop qualification — development only

No public release or automatic update channel is enabled. Apple Developer/notarization access, Windows signing credentials and a Mac test device have not been provided. Live Canadian EMR filing remains disabled. This checklist does not establish Ontario qualification, PHIPA compliance or clinical accuracy.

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

## Signing and update work when resources are available

1. Use owner-controlled signing identities stored in the OS/keychain or approved secret manager; never paste certificates/passwords into chat or commit them. Public packaging needs a separate reviewed configuration: the current build script deliberately disables signing and publishing.
2. Build on each target. Run `npm run check:signature -- <artifact> <expected-identity>` there. Verify both Windows application and installer; for Mac verify the application, then separately validate the distributed DMG with Gatekeeper/stapler. Exercise clean install and upgrade under a non-admin clinic account.
3. Select an approved HTTPS update host and a packaging-compatible signed updater. The current Windows artifact is NSIS; Electron's built-in Squirrel updater is not an NSIS update implementation. Do not flip `automaticUpdates` or merely add an update URL.
4. Before enabling updates, implement and test publisher/signature verification, artifact integrity, pinned channel and monotonic version policy, rollback/recovery for failed installs, no installation/restart during recording or unsaved work, explicit user scheduling and managed-clinic rollout controls. Test tampered artifacts, wrong publisher, downgrade, interrupted download, offline launch, revoked certificate, invalid feed and failed restart. Keep patient/visit identifiers out of update requests and logs.
5. Keep `check:release` blocking until target-platform evidence, independent security/privacy review, signing and verified update delivery are actually complete. No environment string is a substitute for those results.

Primary references: [Electron security](https://www.electronjs.org/docs/latest/tutorial/security), [code signing](https://www.electronjs.org/docs/latest/tutorial/code-signing), [updater platform requirements](https://www.electronjs.org/docs/latest/api/auto-updater). Preparation only; no release credentials or update service have been provisioned.
