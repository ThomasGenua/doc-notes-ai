# Recording-to-note handoff safety

Local qualification, 2026-09-27. This follows the merge of PR #157 at
`9d8ccb6b79ca9978b3863c8225dd3563c0b3b46e`. It is a focused scribe hardening
change, not approval for production or an expansion of the pilot surface.

## Defects addressed

- Recovery previously deleted source segments immediately after putting their
  transcript in React state. Closing that unsaved tab could lose both copies.
  Recovered sources now stay open until a note insert returns a saved note ID.
- Normal attachment previously closed the captured recording before inserting
  the note. A refused insert now leaves recovery sources untouched; claiming
  and deleting segments happens only after the save acknowledgement.
- A cleanup failure after a successful insert is reported as **saved, cleanup
  incomplete**. The attach button remains disabled, rather than inviting an
  immediate duplicate insert. This is an in-session guard, not server-side
  idempotency.
- Recovery requires consent for the current patient. Recovery and discard
  operations are mutually exclusive, and late recovery replies are ignored
  after encounter identity changes or unmount.
- Clear detaches the current recording handle and rechecks recovery; it does
  not delete server audio. Recovered-but-unsaved text has a visible warning.
- An empty, failed or rejected segment makes recovery fail as a whole rather
  than presenting a partial transcript as complete. A genuinely silent segment
  is conservatively treated as incomplete; no audio is deleted by this check.
- Ending a paused encounter now explicitly triggers the ambient pipeline's
  completion effect. The prior effect depended on unrelated callback changes
  to notice that transition.

The four new interface messages have entries in all six non-English locales.
Patient speech and note contents are not translated by the interface catalog.
The existing 36-hour recovery offer and retention policy are unchanged.

## Local evidence

Windows, Node 24.11.0, existing frontend dependencies, synthetic data only.
No paid model calls, real patient data, production writes or deployment.

- Full frontend suite: 1,633 tests across 145 files passed. Three additional
  edge-case tests were added afterward and are covered by the final focused
  run; the full-suite count must not be read as including those additions.
- Final focused run: 117/117 passed, including component handoff, segmented
  recovery, multilingual interface catalog checks, repeated recovery clicks,
  empty-segment retry and leaving and returning to an unsaved encounter.
- Frontend typecheck passed. ESLint: zero errors; warning debt unchanged at
  239 explicit-any and 118 other warnings.
- Pilot production build and bundle scope passed: 12 pilot screens included,
  119 non-pilot screens absent. No schema or server code changed.
- Browser scribe suite: 10/10 passed, including two authentication setup cases.
  A new regression seeds a synthetic recovery row, transcribes it, forces a
  note-insert failure, verifies zero deletion requests and unchanged database
  source keys, reloads, and recovers the source again.
- Browser tests use real local auth, consent/disclosure, URL signing, API and
  PostgreSQL under a non-BYPASSRLS role. The model is a local stub. The new
  recovery test intercepts the signed object download with synthetic WAV bytes
  and refuses any attempted object deletion. This is **not** evidence of an S3
  upload/download/delete round trip. The retained-audio storage test was
  explicitly excluded. The disposable database was stopped after testing.

## Still required

1. **Server-owned recording lifecycle and reconciliation.** Segment upload and
   row linkage are separate requests: a failed pointer update can still orphan
   an uploaded object. A durable upload reservation/reconciliation design is
   needed. This change does not solve that window.
2. **Atomic claims and save idempotency.** Cleanup still uses client-snapshotted
   segment keys and separate storage/database writes. Concurrent tabs, a late
   segment flush, partial deletion, or a lost note-save acknowledgement need
   server-side concurrency/idempotency protections. Do not interpret these
   client ordering guards as an exactly-once or no-data-loss guarantee.
3. **Real object storage and device qualification.** Exercise capture, recovery,
   failure injection, retention and playback against the intended private
   Canadian store; test physical microphones, sleep, crashes and supported
   desktop/mobile browsers. Synthetic transcription does not measure accuracy.
4. **Clean Node 22 CI.** Actions jobs for the preceding PR were prevented from
   starting by an Actions budget. No budget or branch protections were changed.
   Local tests are evidence, not a replacement for that release gate.
5. **Native-speaker and operational sign-off.** Review translations and complete
   the residency, backup/restore, monitoring, privacy and release gates in
   [release-candidate.md](./release-candidate.md) before real-patient use.

The first clinic's Canadian EMR and approved sandbox access remain a separate
user/vendor decision. Manual export profiles are not live EMR integrations.
