# Recording flush boundaries and in-session retry

Local qualification, 2026-09-27, following PR #158 merged at
`ba338878369bb16193a1212443fb030ff55ee28e`.

## What changed

The previous flush guard returned immediately if an upload was already active.
Finish also cleared the capture buffer immediately. Together, those paths could
skip the final audio tail. A failed flush was retried with everything captured
since the last success, changing the batch rather than retrying it identically.

- A per-capture queue serializes writes, seals each pending PCM batch against
  extension, and preserves exactly that batch on a refusal or rejection.
- Final flushes join an in-flight upload and drain the remaining tail in order.
  A failure stops the pump; it does not spin or skip ahead to newer audio.
- Finish releases the microphone immediately, but remains in `finishing` until
  recovery saving and transcription settle. A new recording and note attachment
  cannot overtake the final write in this session.
- Failed final recovery saving remains visible even if transcription succeeds.
  A deliberate **Retry recovery save** retries the retained batch; a tab-close
  warning remains while that buffer is at risk. Explicit Clear or a confirmed
  note save ends the in-memory retry session. No browser storage is added.
- Once an upload is acknowledged, a failed database-link write retries the
  same object key. A weak, in-memory cache avoids another upload of that batch.
  Mismatched recording IDs, prior keys or durations refuse cached-key reuse.
- A late pause callback cannot close a resumed capture graph. Cancelled queues
  do not initiate further writes or publish completion into a new session.
- New status/retry copy is included in all six non-English interface locales.
  Translation review by native-speaking clinicians remains outstanding.

## Scope and limitations

This is a prerequisite for durable server reservations, **not that ledger**.
The initial investigation confirmed the server change also needs immutable
retry boundaries, reconciliation, cleanup and multi-tab concurrency rules;
this patch isolates and verifies the recorder prerequisite first.

1. Closing/crashing the tab after object upload but before its pointer is
   committed can still leave unlinked audio. The weak cache does not survive
   reload. A lost PUT acknowledgement also cannot be reconciled here.
2. A future server upload reservation must be persisted before issuing a PUT
   URL, bind the recording/position and exact content checksum/size, and let
   retries or a later session finalize that same reservation. Test lost
   acknowledgements and competing tabs. Missing/ambiguous segments must not be
   silently omitted from a recovered transcript.
3. Reservation reconciliation needs a retention path for every possible key,
   including abandoned uploads, closed recordings and account deletion. Do not
   clear the only object reference before deletion succeeds. Account deletion
   and expired signed uploads need explicit qualification in that design.
4. Existing cross-tab record claims, server-side note-save idempotency and
   object/database atomicity remain unresolved. No exactly-once or no-data-loss
   guarantee is made by these client changes.
5. Retention windows, capture duration limits, pilot view gating and schemas
   are unchanged. No new medical modules or live EMR integration are enabled.

## Verification environment

Windows, Node 24.11.0, existing frontend dependency installation, disposable
loopback PostgreSQL with a non-BYPASSRLS API role, and a local fake AI gateway.
Only synthetic fixtures were used. No production writes, real PHI, paid model
calls, dependency upgrades or deployment.

The new browser regression uses real capture, API, URL signing, consent and
database writes. It intentionally intercepts object PUT/GET requests in memory,
fails the first recording-row PATCH, verifies that retry produces two pointer
attempts but only one PUT, then reloads and recovers the linked recording.
That is evidence of the handoff contract, **not** an S3 durability, encryption,
signature-enforcement or real-provider round trip. The retained-audio storage
browser test remains excluded.

Typechecking, lint (zero errors; existing warning debt unchanged), pilot build
and bundle scope passed. The build includes 12 pilot screens and excludes 119
non-pilot screens.

- Full frontend suite: 1,652/1,652 tests across 147 files passed.
- Final focused suite: 151/151 tests across seven files passed, covering queue
  ordering, immutable retry batches, pointer-write retries, hook/UI states and
  multilingual interface coverage.
- Scribe browser suite: 11/11 passed, including two authentication setup cases.
- ESLint warning ledger is unchanged: 239 explicit-any and 118 other warnings.
- No schema or server implementation changed; the server full suite was not
  rerun. Real local server routes were exercised by the browser tests.

Clean Node 22 CI is still a release gate: PR #158's jobs could not start because
of the repository Actions budget. No spending settings, branch protections or
checks were bypassed. Real storage/device testing and the operational/privacy
gates in [release-candidate.md](./release-candidate.md) remain required.
