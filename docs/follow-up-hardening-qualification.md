# Follow-up and recording hardening — local qualification

Date: 2026-09-27. Base: `8bf973fddf220f0a9f2a508709f688109ebadd34`.

This is engineering evidence for the follow-up/reminder and capture changes,
not approval to process real patient encounters. The release gates in
[release-candidate.md](./release-candidate.md) remain in force.

## Scope

- Shared, reasoned lifecycle actions on the note, reminder queue and gated task
  screens; no quick/bulk completion or destructive task deletion.
- PostgreSQL status validation, server-clinic-day rescheduling, lifecycle
  history triggers, precise concurrency tokens and idempotent reminder actions.
- Private in-app due/overdue reminders. Acknowledgement and snooze never mean
  the underlying work happened and never move its due date.
- Conservative interval parsing across English and the six supported UI
  languages, plus advisory same-note duplicate warnings. Clinician review stays
  mandatory; no new diagnosis, treatment, order, referral or delivery automation.
- AudioWorklet capture, stateful resampling, packed immutable upload snapshots,
  immediate microphone release on Pause and retryable failed uploads.

## Environment and evidence

Windows, Node 24.11.0 (CI uses Node 22), disposable loopback PostgreSQL with a
non-BYPASSRLS API role, synthetic fixtures and a local fake AI gateway. No paid
model calls, real PHI, production writes or production deployment were used.
The existing frontend dependency installation was used; the server dependencies
were installed from the checked-in lockfile.

- Fresh database: 141 applicable migrations, including `0024`, applied.
  Two platform-only Supabase migrations were skipped by the existing runner.
- Focused database/HTTP regression: 60 tests passed (lifecycle, ownership,
  duplicate receipts, precise timestamps, direct-write guards and reminders).
- Frontend and server typechecks, generated-type drift, schema invariants and
  query scan passed.
- ESLint has no errors and the warning debt remains at 239 explicit-any and
  118 other warnings. The ledger launcher now works on Windows without a shell.
- Pilot production build and bundle scope passed: 12 pilot screens present,
  119 non-pilot screens absent. The worklet asset ships with that build.
- Audio unit checks simulate 30 minutes at both 44.1 and 48 kHz with exact
  output sample counts. This is not a 30-minute real-device or retention test;
  the existing retention/time limits are unchanged.

- Frontend full suite: 1,618/1,618 passed, exit 0, with two workers and a 15-second
  local timeout. Worker-shutdown warnings occurred on this busy Windows host.
  The final focused feature run passed 98/98, including the subsequently added
  rejected-upload regression. Typechecking was repeated after that test.
- Server full suite: 779 passed, zero failed assertions, five cancelled and
  three skipped. The patient-export suite's setup hit a local connection
  timeout; its five tests passed on a separate rerun. This is not an assertion
  that one uninterrupted full server run was green. Backup-destination tests
  ran with Git Bash ahead of the unavailable WSL shell.

- The isolated pilot browser run passed all 19 selected checks (including two
  authentication setup cases): reminder persistence, reasoned closure,
  reopen/reschedule/withdraw history, stale tabs, exports, consent, synthetic
  recording capture, transcription and pause/resume. Retained-audio storage
  is explicitly excluded. Playwright's matching Chromium headless shell was
  used, with a local fake model service; this does not score a real model.
- Separate full-surface build: 3/3 selected browser checks passed (two setup
  cases plus note-created tasks appearing on the gated task list). The default
  pilot build was restored afterward; the task screen is not promoted.

Earlier runs spanning a machine suspension or missing the test-only TOTP key are invalid
qualification evidence, not product passes. One early browser run also
incorrectly included a full-surface test against the gated pilot build. Later
shared-port attempts reached another project's preview (a different 404 page);
qualification therefore uses a dedicated port and refuses server reuse.

## Deployment and outstanding gates

1. Before migration, review the non-PHI status-count query in
   [follow-up-tasks.md](./follow-up-tasks.md). Unsupported legacy statuses fail
   migration without silently rewriting clinical records. Apply `0024` before
   shipping clients that call the reminder RPCs. Set the same clinic timezone
   for the API and frontend build.
2. Re-run clean Node 22 CI. GitHub Actions on the current main revision was
   prevented from starting by an Actions budget; resolving that is an owner
   spending decision. No budget, branch protection or required checks were
   changed or bypassed here.
3. Run the recording matrix with actual USB/Bluetooth/built-in microphones,
   Safari/iOS, Android and supported desktop browsers. Include unplug, tab
   close, sleep, network loss and long encounters. Synthetic audio does not
   establish transcription accuracy or device compatibility.
4. Qualify object-storage capture/recovery and retained-audio playback. Local
   browser runs here do not have a working object store; the retained-audio
   storage round-trip test is excluded, not claimed as passing.
5. Complete Canadian-host DNS/TLS, database/object-store residency evidence,
   encrypted off-account backups, an independent restore drill, reset email,
   alert delivery, named operators and privacy/legal sign-off. Local scheduler
   warnings about missing backup/restore qualification are expected, not green
   operational evidence.
6. Have native-speaking clinicians review timing phrases and reminder copy in
   all six non-English languages. The parser deliberately leaves ambiguous or
   unsupported prose unset; similarity warnings are lexical, not semantic.
7. Choose the first clinic's Canadian EMR and obtain approved sandbox access
   before attempting a live integration. Existing export profiles are manual
   handoffs, not accepted API submissions.

Do not enable additional gated medical modules or start real-patient use based
on this local report. No merge or production rollout is implied.
