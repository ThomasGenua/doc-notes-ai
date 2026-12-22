# Scheduled jobs (tracker #17)

The application defines the work; **the host scheduler must actually run it**. Merging cron documentation is not the same as a live crontab/systemd timer.

## Required jobs (production)

| Job | Command / entry | Suggested cadence | Owner |
| --- | --- | --- | --- |
| Database backup | Encrypted dump to the off-account bucket (`deploy/` backup scripts) | At least daily; verify immutable flag | Deployment |
| WAL archiving and base backup | Host timer running `deploy/wal-archive.sh`; PostgreSQL writes WAL through `deploy/pg-archive-wal.sh` | Timer every minute; base backup at most weekly | Deployment |
| Backup freshness check | Run `npm --prefix server run backup:check -- --live` for the archive and bucket. Confirm the latest successful backup in `GET /cron/status`. | Daily | Deployment |
| Restore drill | Dump drill (`server/scripts/restore-drill.sh`) and PITR drill (`deploy/restore-drill.sh`) onto a **separate** host | At least quarterly before and during pilot; PITR marker warns after 30 days | Deployment + privacy |
| Audio retention purge | Existing audio retention path / `AUDIO_RETENTION_DAYS` | Daily | Privacy |
| Followed research questions | API scheduler job `research-question-watches` (see [Research Hub](../research-hub.md#follow-a-question)); monitor `GET /cron/status` | Every five minutes, processing completed UTC days | Deployment |
| Clinic protocol source checks | API job `protocol-source-reviews`; monitor `GET /cron/status` and the last successful check shown per source | Polls every five minutes; up to eight due PMIDs per run, daily per link; failed fetches retry after 30 minutes | Deployment |
| Reminder email nudges | API job `reminder-notifications`; monitor `GET /cron/status` and the `detail` counts on each run | Hourly, in-process. One email per appointment time, so a visit that is moved is reminded again; portal nudges at most every 24 hours; follow-up nudges at most every 7 days; opt-outs honoured before every send | Deployment + privacy |
| Certificate expiry | Monitor TLS notAfter | Daily | Deployment |
| Dependency / image updates | Rebuild from lockfiles; do not auto-merge to `main` | Weekly review | Deployment |
| Pilot metrics snapshot | `npx tsx server/scripts/pilot-report.ts` | Weekly during pilot | Deployment |

The research watch job runs in the API process; leave at least one API scheduler enabled (`SCHEDULER_DISABLED` unset or false). It needs no second timer. For externally driven jobs, use systemd timers, Kubernetes CronJobs, or the provider’s scheduler. Record the timer unit names next to the owners in `deploy/ops-owners.env` comments.

## Reminder email job

`reminder-notifications` runs hourly inside the API process. It selects only `public.reminder_settings` rows with `enabled = true`; a practice that has never saved the settings screen is never contacted. The job sends PHI-free email only (no SMS, push or analytics) and checks `public.notification_optouts` before every send. Every attempt is recorded in `public.notification_log`; the table has no body column.

Before enabling it for a clinic:

- Set `RESEND_API_KEY` and `MAIL_FROM` on the API host. Without a key, production refuses to send rather than silently dropping mail.
- Verify the sending domain with SPF, DKIM and DMARC, then send one real message to a controlled inbox. A green test suite does not prove inbox placement.
- Confirm `APP_URL` is the public portal URL. Every message links to `${APP_URL}/portal`; the unsubscribe link is `${API_URL}/notifications/unsubscribe?token=…`, because the API answers it.
- Decide whether the practice may include its own name in the email (`include_clinic_name`, off by default).
- Watch the `sent`, `failed` and `optedOut` counts in the run detail. A failed send is logged and does not stop the next patient; repeated failures point at the provider or the domain, not the scheduler.
- Do not enable it for a practice until the clinic has reviewed the wording and the opt-out route with its privacy lead.

## Do not

- Rely on a developer laptop
- Run backups only in the same account as production without immutability
- Skip restore drills because dumps exist
- Treat a local WAL archive as an off-machine backup: it dies with the host
- Assume `archive_mode=on` proves the shipper uploaded anything
