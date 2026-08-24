# Clinic pilot acceptance

Do this on the production candidate with synthetic patients, then repeat the
workflow with the clinic lead before any real encounter. Record build SHA,
deployment URL, date, clinician, observer, browser/device and every deviation.

## Ten-encounter dry run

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
   review it against the source, edit it, approve it and export it. Approving
   the note completes the visit — the daily schedule must then read Completed.
   Automated coverage: one browser loop in `e2e/clinic-day.spec.ts`, and ten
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

## Operational acceptance

- `deploy/qualify-production.sh --run` passes, including production mail
  (`RESEND_API_KEY`, `MAIL_FROM`, `APP_URL=https://APP_DOMAIN`) and a clinical
  `S3_BUCKET` that is not the backup bucket.
- A clinician can complete the password-reset mail loop (capture in CI,
  Resend on the host) and sign in with the new password.
- External `deploy/monitor.sh` is scheduled and a forced failure pages the named
  on-call contact.
- An encrypted object-locked backup is visible in the second account.
- `server/scripts/restore-drill.sh` succeeds on the separate recovery host and
  `/ops/status` is green afterward.
- The incident-response contact table is complete and a tabletop exercise was
  performed.

## Sign-off

| Responsibility | Name | Date | Decision / conditions |
|---|---|---|---|
| Clinic lead | **REQUIRED** | | |
| Privacy officer | **REQUIRED** | | |
| Deployment owner | **REQUIRED** | | |
| Legal/privacy counsel | **REQUIRED** | | |

Any unresolved clinical-safety or privacy deviation blocks real-patient use.
Feature requests for the 100+ gated screens do not.
