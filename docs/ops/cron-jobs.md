# Scheduled jobs (tracker #17)

The application defines the work; **the host scheduler must actually run it**. Merging cron documentation is not the same as a live crontab/systemd timer.

## Required jobs (production)

| Job | Command / entry | Suggested cadence | Owner |
| --- | --- | --- | --- |
| Database backup | Encrypted dump to the off-account bucket (`deploy/` backup scripts) | At least daily; verify immutable flag | Deployment |
| Backup freshness check | `deploy/qualify-production.sh` backup probes or equivalent | Daily | Deployment |
| Restore drill | Restore onto a **separate** host | At least quarterly before and during pilot | Deployment + privacy |
| Audio retention purge | Existing audio retention path / `AUDIO_RETENTION_DAYS` | Daily | Privacy |
| Certificate expiry | Monitor TLS notAfter | Daily | Deployment |
| Dependency / image updates | Rebuild from lockfiles; do not auto-merge to `main` | Weekly review | Deployment |
| Pilot metrics snapshot | `npx tsx server/scripts/pilot-report.ts` | Weekly during pilot | Deployment |

Wire these in systemd timers, Kubernetes CronJobs, or the provider’s scheduler. Record the timer unit names next to the owners in `deploy/ops-owners.env` comments.

## Do not

- Rely on a developer laptop
- Run backups only in the same account as production without immutability
- Skip restore drills because dumps exist
