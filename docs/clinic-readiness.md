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

## Automatic error categories (separate from the downloadable report)

The legacy automatic `/client-errors` path now accepts only version 1 of a
strict contract: one of `runtime_error`, `unhandled_rejection`, `render_error`,
`manual_error`, or `retry_failed`, plus a validated 40-character frontend commit
revision (or null). No original message, stack, URL, user agent, patient identifier
or caller-supplied context is copied into the browser history or this payload.
Browser history is capped at 100 fixed-category entries; uploads are capped at
one per category per page load, without retries. Clearing local history does not
reset that upload budget. Console output added by this tracker is also fixed-code
only; this is not a guarantee about browser/framework logs or other app code.

Requests omit credentials and referrer, do not follow redirects, and are not
cached. The API deliberately remains unauthenticated so pre-login crashes can be
counted. Treat its reports as untrusted signals, not verified incidents or usage
metrics. A dedicated router is mounted after CORS but before the normal request
logger, body parsers and authentication/global-limit middleware. It has its own
20-per-minute address limiter and 1 KiB JSON limit, refuses compressed bodies,
rejects unknown/legacy fields, and terminates its own failures. Only successful
schema validation reaches its independent logger; malformed JSON, rejection
details and request headers never reach the normal application logger. The
logger still supplies an operational timestamp. No database migration is needed.

Deploy the API first, then the matching frontend. Old open tabs can continue to
send their old payload until they reload; the updated API refuses those reports
without logging their contents. This temporarily loses those error reports, not
clinical functionality. Do not force a reload during a consultation. An old API
rejects the new fixed-code payload, so deploy both pieces to restore reporting.

This patch cannot remove historical logs or control a reverse proxy, browser
extension, infrastructure access logs or third-party log collection. Operators
must separately verify those systems do not capture request bodies, sensitive
headers or query strings, and restrict log access/retention. Do not delete old
logs or assume a breach based solely on this code finding; any historical review
needs the clinic's authorized process. The boundary follows the data-exclusion
principle in the [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude).
