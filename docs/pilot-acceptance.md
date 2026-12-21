# Clinic pilot acceptance

The [callback, spoken-shortcut, guidance and routine exercises](./clinic-callbacks-and-shortcuts.md#pilot-checks--synthetic-records-only) extend this packet. Use synthetic records for these exercises.

Do this on the production candidate with synthetic patients, then repeat the
workflow with the clinic lead before any real encounter. Record build SHA,
deployment URL, date, clinician, observer, browser/device and every deviation.

Complete [operational acceptance](#operational-acceptance) on the Canadian
production host using the [deployment guide](./deployment.md). Record legal
decisions in [legal-signoff.md](./legal-signoff.md).

Numeric gates for recruiting the next clinician are defined once in
`server/src/release/pilot-acceptance.ts`, re-exported to the frontend by
`src/lib/pilotAcceptance.ts`, and printed by `npx tsx server/scripts/pilot-report.ts`.

The [candidate-bound release report](./pilot-release-report.md) combines local
software results, scoped synthetic metrics and recorded external evidence. It
does not perform the physical-device, production or clinical approval exercises
below. Missing evidence is blocking, including hosted jobs that never started.
For the pre-live packet, week-over-week retention is explicitly a later
partner-expansion gate, not a fabricated pass from synthetic accounts.

The [document and scribe review pilot exercise](./scribe-review-pilot.md) adds
synthetic document extraction, long-recording review, explicit speaker roles
and approved documentation preferences, plus device, language and EMR gates.
Those operator exercises remain **NOT RUN** until evidence is recorded.

## Ontario paperwork and evidence tools: three synthetic exercises

The clinic arranges the reviewers. These exercises have **not** been accepted by a clinic.
Use a test clinic and fictitious charts; record the build, elapsed time, blocked steps and
reviewer decision, not patient details or worksheet text.

| Exercise | What the reviewer should see |
| --- | --- |
| Open a synthetic consultation, look up an exact DIN from the current Ontario formulary, and prepare a Limited Use or Exceptional Access worksheet. Select one documented prescription and mark its outcome unknown. | The clinician must check the official criteria. The selected prescription does not become a treatment failure. Edit the preview: copy requires a new confirmation, and the copied worksheet says it was not submitted. Switch charts: the old draft is gone. Do not submit anything to the Ministry. |
| In Ask Canadian Guidance, try a non-catalog question about toddler sleep. Then choose a related question. Have two active clinic providers request the same fixed topic and one remove their request. | The age range and exclusions are visible; choosing fills the question without answering it. A separate lookup respects clinical sign-off. The clinic count rises by two and falls by one; neither the question nor a patient appears on the board. |
| Have the owner link a known public PMID to a current, approved test playbook version. Check the inbox from the owner account and from a different provider account. | A new link alone does not create an alert. Ask the technical reviewer to run `server/src/clinical/connected/protocol-reviews.database.test.ts` on a disposable test database: it simulates a change and checks owner visibility, deduplication and review history. Do not count that automated result as a clinician observing a changed paper. |

See the [Ontario worksheet](./ontario-formulary.md), [guidance review packet](./canadian-guidance-review.md)
and [protocol source reviews](./research-hub.md) for the workflow details.

For the in-visit update, add these three checks before using real data:

1. Find two strengths of the same drug by name in a synthetic consultation, select one, and confirm the DIN. Copy the EAP worksheet; verify no follow-up exists. Explicitly save a follow-up with an owner and date; confirm that approval cannot be claimed without the chart's reviewed Ministry letter. Never send the exercise to SADIE.
2. Correct “patient” to “caregiver” in a synthetic note that already has a manually edited plan. Confirm the plan survives verbatim, cancellation leaves the original untouched, and applying requires fresh review. Resume the saved workspace to check the previous version is available.
3. Use real votes in a **test** clinic to select editorial topics. Confirm a second clinician sees the status change when the owner sets the review date, but cannot publish an answer by voting. Record missing source rights or missing independent clinical review as outstanding, not as a passed clinical sign-off.

## Pilot-wide acceptance gates

Before trying visit follow-through with real records, rehearse these with synthetic records:

- From a signed note send a confirmed window. A covered receptionist books it, another cannot double-book it, and the clinician sees the actual time. Move it, cancel it, then rebook it. Check both the signed note and **My follow-up bookings**. Revoke sharing and verify that the staff account no longer sees that clinician's queue.
- Save a partly written EAP worksheet including a manual edit to the generated text. Leave and resume in the same chart. After changing a selected prescription, verify the prior wording is available for comparison but cannot be copied as a verified worksheet. There should be no new care case or submission.
- From a signed note track one already ordered test without searching for the patient again. Open it from the existing register and try an identical retry from another tab. There must be one expected result, no lab order and no recorded patient contact. A merely considered test must not be recorded.

| Metric | Pass |
| --- | --- |
| Documentation time (recording → note attached) | median ≤ 10 min, p90 ≤ 20 min |
| Explicit critical corrections | ≤ 10% of drafted notes |
| Mean AI-draft acceptance | ≥ 70% |
| EMR export confirmed (approved notes, same clinic day) | ≥ 95% |
| Session failures (recording/transcription) | ≤ 5% of recordings started |
| Clinician retention (week-over-week) | ≥ 80% |
| Synthetic encounters before live partners | 10 |
| Design partners after synthetics pass | 3–5 |

Do not recruit live partners until the ten synthetic encounters pass **and**
the operational and legal rows below are signed.

**Problem reports.** The scribe and note screens have a "Report a problem"
button. The clinician picks what went wrong from a fixed list (the draft said
something that was not said, left something out, put it in the wrong place; the
transcript misheard; the recording failed; too slow; hard to use; other). The
report is a PHI-free metric event holding that kind, the screen and the note or
scribe-session id; there is no free-text field, so no clinical detail can be
sent with it. `npm run pilot:report` counts them by week and lists the most
recent twenty with their note ids, for the operator to follow up with the
clinician, who has the chart.

## Ten-encounter dry run

Three additional synthetic checks: (1) verify the Ministry release date and check a changed Ontario listing; (2) send a report for two fictitious charts with identical names and dates of birth and verify neither receives a result until an independent identifier and the original are confirmed; (3) have two covered receptionists try to fill one cancellation, including an unsuccessful call and a lost booking response. Measure time to confirmed rebooking, and verify one appointment, not two. Do not use real patient records or notify a patient for these exercises.

For ten separate synthetic visits:

1. Sign in with two-factor authentication.
2. Open the daily schedule, book the visit in the clinic timezone, and check it
   in. On at least one visit, exercise reschedule; on one, cancellation; on one,
   the explicit intentional-overlap warning.
3. Open the chart and record AI consent. On one patient withdraw it and prove
   the scribe refuses; then record a new grant using the current notice.
4. Record vitals. Exercise one impossible value (must block) and one possible
   critical value (must warn and require acknowledgement).
5. From the checked-in visit, start the encounter. That opens the scribe with
   the named patient and the appointment already attached. Draft the note,
   review it against the source, edit it, and approve it. Approving the note
   completes the visit — the daily schedule must then read Completed. Approval
   is **not** proof the note reached the clinic EMR. Record an export attempt
   (destination, method, document hash) and confirm receipt. The certified EMR
   remains the system of record.
   Automated coverage: one browser loop in `e2e/clinic-day.spec.ts`, the
   handoff ledger in `server/src/authz/emr-handoff.test.ts`, and ten
   non-overlapping visits in `server/src/authz/clinic-day-safety.test.ts`.
6. Reload the browser after every saved record and confirm it came back from
   Postgres rather than component state.
7. Sign out and confirm protected pages and browser PHI storage are unavailable.

Include:

- one browser whose timezone differs from the clinic timezone;
- a failed/retried network request;
- an API restart during the run;
- a second clinician account proving cross-clinician isolation;
- a 2FA recovery-code exercise.

Automated coverage, which the human run does not replace: `e2e/time-zone.spec.ts`
(a browser in Pacific/Honolulu against a Toronto clinic), `e2e/api-restart.spec.ts`
(a real API process stopped and cold-started mid-visit, which is also the failed
and retried request), `e2e/two-factor.spec.ts` (authenticator and backup-code
sign-in, a spent code refused) and the isolation assertions in
`e2e/patients.spec.ts` and `e2e/sign-in.spec.ts`.

## Operational acceptance

Must run on a **real Canadian host**, not this repository's CI VM.

- Production DNS and TLS for `APP_DOMAIN` / `API_DOMAIN`.
- Canadian Postgres and clinical object storage (`AWS_REGION=ca-central-1` or
  equivalent).
- Canadian or self-hosted AI, **or** an approved cross-border processing
  agreement. Clinical AI stays off (`AI_CLINICAL_FUNCTIONS_ENABLED=false`)
  unless a regulatory decision turns it on.
- Verify production mail (`RESEND_API_KEY`, `MAIL_FROM`, `APP_URL=https://APP_DOMAIN`)
  and confirm the clinical `S3_BUCKET` is separate from the backup bucket.
- The clinical bucket has a CORS rule for `APP_DOMAIN`, and the preflight check
  in [deployment.md](./deployment.md#the-clinical-bucket-needs-a-cors-rule)
  returns the origin. Without it every browser recording upload fails and the
  server logs nothing; a clinician then completes a real recording, finishes it
  and confirms the audio is playable from the saved note.
- A clinician can complete the password-reset mail loop (capture in CI,
  Resend on the host) and sign in with the new password.
- Schedule `node deploy/monitor.mjs` on a separate monitoring host with
  `MONITOR_APP_URL` and `MONITOR_API_URL` set. Verify a test failure pages
  the named on-call contact.
- An encrypted object-locked backup is visible in a **second account**.
- `server/scripts/restore-drill.sh` succeeds on the separate recovery host and
  `/ops/status` is green afterward.
- Named privacy, incident, legal and deployment owners in `deploy/ops-owners.env`.
- The incident-response contact table is complete and a tabletop exercise was
  performed.

See [ops/deployment-checklist.md](./ops/deployment-checklist.md) and
[ops/cron-jobs.md](./ops/cron-jobs.md).

## Sign-off

| Responsibility | Name | Date | Decision / conditions |
|---|---|---|---|
| Clinic lead | **REQUIRED** | | |
| Privacy officer | **REQUIRED** | | |
| Deployment owner | **REQUIRED** | | |
| Legal/privacy counsel | **REQUIRED** | | |

Any unresolved clinical-safety or privacy deviation blocks real-patient use.
Feature requests for the 100+ gated screens do not.
