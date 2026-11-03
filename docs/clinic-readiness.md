# Clinic checks and local support diagnostics

The Consultations screen has a **Ready for clinic** disclosure. It is a set of
technical observations, never a clinical-release badge. It makes no calls until
the clinician opens it and explicitly starts a check. Audio testing additionally
requires the existing local-check consent checkbox. No AI call is made.

## What is checked

- The selected microphone, or microphone plus shared call audio, can be metered
  locally for up to 30 seconds. There is no recording, playback, upload or
  transcription. Silence is not labelled a broken connection. Changing input,
  capture mode, device availability, closing the panel, starting an encounter or
  locking the desktop stops the test and releases streams, including late grants.
- `POST /scribe/clinic-check` uses normal authentication and its own three-per-
  minute clinician limit. Only an empty JSON object is accepted. The server
  writes fixed, nonclinical bytes to a fresh opaque `gptdoc-diagnostics/` key,
  verifies size, SHA-256 and AES256 encryption, then deletes the actual version.
  Cleanup is attempted even after an unconfirmed write. Failures return enums,
  not storage names, signed URLs or provider error text. Responses are no-store.
- A separate authenticated WebSocket connects after the normal API refresh path
  completes. It closes immediately after opening, subscribes to no topics and
  never replaces the application's live socket. The handshake is bounded to
  five seconds; the complete frontend check is bounded to 24 seconds. Cancellation,
  account change, network change, panel closure and capture disable late results.
- Desktop recovery reports the existing vault's locked/unlocked/error state.
  It does not list files, read patient metadata or claim disk writes were tested.
  The browser is explicitly distinguished: unsent audio is not protected by the
  server's recovery ledger. Connection results become stale after five minutes.

This does **not** test browser-to-bucket upload CORS, sustained network capacity,
event delivery/reconnection, transcription accuracy, clinical AI, consent adequacy,
storage geography, backups, EMR filing, or release approval. Continue the existing
production and clinic-device qualification procedures. A successful handshake is
not proof that notifications are arriving.

## Deployment

Deploy matching API/frontend; no database migration or new credential is needed.
The existing clinical bucket credentials need PutObject/GetObject/DeleteObject
on the narrowly scoped `gptdoc-diagnostics/*` prefix and GetObjectVersion/
DeleteObjectVersion for versioned storage. Do not broaden permissions on patient
objects. An operator may apply a short lifecycle to this synthetic-only prefix,
including noncurrent versions: a crash, delayed PUT or deletion outage can leave
an object behind. No PHI or account identifier is put in these objects or keys.
This code does not configure a bucket lifecycle or change a production server.

The synthetic probe uses the existing S3 region/endpoint safeguards and expected
bucket owner. Each storage request has a four-second abort signal and no retry.
It is a server-side storage probe, not a presigned browser upload test. A failed
cleanup is not presented as a passing check.

Build identity is embedded in the frontend, not fetched from a possibly newer
server at report time. Builds accept a full commit SHA through VITE_APP_REVISION,
APP_VERSION, GIT_COMMIT or GITHUB_SHA, or use available Git metadata. Invalid or
absent identity is `unknown`; dirty source and unavailable Git state are explicit.
No environment values other than the validated commit are included.

## Exportable diagnostics

The existing **Report a problem** dialog now has an independent technical preview
and JSON download. Its existing pilot-feedback submission is unchanged; the
diagnostic file is never attached or sent automatically. A download is not a
support ticket. The user can inspect the exact bytes before downloading, select
the preview if download is unsupported, or clear the in-memory history.

The fixed schema includes build identity, coarse browser/OS family, online hint,
recovery capability, last connection-check results, and at most 20 allowlisted
operation observations from the last 30 minutes. Operations are workspace,
recording API, transcription, note writes, clinic check and realtime handshake.
This is intentionally not a comprehensive error log. Direct storage/network
calls outside the observed API paths may not appear. Unknown operations are
discarded, not included as free text. Only fixed enums, HTTP status numbers and
timestamps are retained. No clinical text, audio, patient/note/session/user IDs,
device labels, URLs, tokens, provider responses, console logs or local-storage
contents are exported. Account changes/sign-out clear history and stale requests
cannot repopulate a new account's report. Nothing persists across page reloads.
The technical schema uses stable English codes independently of the translated UI.

Treat even technical reports as private operational information: timestamps can
be correlated with other records. Share only with the intended support/operator
contact and follow clinic retention policy. Automated tests verify field allowlists,
failure states, cancellation and synthetic storage protocol behavior; they do not
replace independent privacy review or real hardware tests.
