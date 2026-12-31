# Release tracker and GitHub issue mapping

Use the actual GitHub issue titles, not numbers from an older internal checklist.
An issue remaining open is not proof that its original code defect still exists;
inspect current behavior and operator evidence before changing its disposition.
This documentation does not close or edit issues.

- [#10](https://github.com/ThomasGenua/doc-notes-ai/issues/10) concerns **US billing
  code sets and Canadian jurisdiction**, not record integrity. Canada is now the
  default jurisdiction and US billing screens are gated. This is not evidence
  of OHIP conformance or approval to expand the scribe pilot.
- [#12](https://github.com/ThomasGenua/doc-notes-ai/issues/12) concerns the
  **public video bridge**, not the clinical-AI scope decision. Public-bridge
  visits are refused by default; a private/contracted provider remains external
  work. A video service of our own is outside the scribe pilot; video and phone
  visits on the clinic's own platform can be booked, joined and documented from
  the pilot screens (see [release-candidate.md](./release-candidate.md)).
- [#16](https://github.com/ThomasGenua/doc-notes-ai/issues/16) concerns
  **backup encryption and off-machine storage**. Code support does not prove
  keys, a second-account target or a separate-host restore drill exist.
  Follow [backup-and-restore.md](./backup-and-restore.md).
- Continuous WAL archiving and a point-in-time restore drill are now in the
  repository (`deploy/wal-archive.sh`, `deploy/restore-drill.sh`), with the RPO
  target stated as five minutes. Configuration and a syntax-checked script are
  not evidence that archiving runs or that a drill has passed: check
  `npm run backup:check` and the drill marker. See
  [backup-and-restore.md](./backup-and-restore.md#continuous-wal-archiving-point-in-time-recovery).
- [#20](https://github.com/ThomasGenua/doc-notes-ai/issues/20) concerned
  **code-scanning results in the Security tab**. It closed on 2026-12-27 after
  the repository was made public and a CodeQL run on `main` uploaded its
  analysis. Open alerts are triaged in the Security tab.
- [#36](https://github.com/ThomasGenua/doc-notes-ai/issues/36) concerns
  **shared-IP authentication rate limits**, not encounter continuity. Current
  `server/src/auth/routes.ts` separates request budgets from the account/source
  failure controls. Verify the present behavior and maintainer disposition
  rather than reimplementing the original ten-sign-in limit fix.

Other release requirements have their own evidence, not assumed issue numbers:
working hosted CI and [main protection](./protect-main.md);
[production qualification](./ops/deployment-checklist.md);
[scheduled jobs](./ops/cron-jobs.md);
[legal/privacy decisions](./legal-signoff.md);
and the [synthetic pilot exercise](./pilot-acceptance.md) before live partners.

OSCAR filing stays qualification-gated. An ambiguous note write (`UNKNOWN`) is
resolved by a clinician through
[operator reconciliation](./oscar-phase4-validation.md#21-operator-reconciliation-of-ambiguous-writes);
recording that decision does not enable live filing.

OHIP reconciliation now imports a batch edit report or remittance advice and
matches it to claims by the identity the batch writer embeds. The importer reads
a labelled synthetic document only: no real MC EDT sample exists in the
repository, so the fixed-width reader is not shipped and the claims screen
stays `unreviewed`. See [ohip-reconciliation.md](./ohip-reconciliation.md) and
[the format note](./reference/ohip-remittance-format.md).

The [pilot release report](./pilot-release-report.md) records these distinctions
for an exact candidate. Local software, external operations and human approval
are separate gates. Clinical-decision AI and unreviewed screens remain outside
the agreed pilot boundary.

Inbound e-fax and HL7 results now enter the existing document holding queue as
held, unassigned items (`source='efax'` or `'hl7'`); neither path files to a
chart. The fax webhook and delivery receipt routes are tested with synthetic
signatures only. The envelope is this deployment's contract, not a qualified
SRFax webhook, and the poller needs an operator relay at
`FAX_INBOUND_FEED_URL`. No live fax provider or laboratory feed has been called.
See [document-intake-and-messaging.md](./document-intake-and-messaging.md#inbound-sources).

Reminder emails are now a persisted policy rather than a localStorage
preference. Migration `0109_reminder_settings.sql` adds per-physician/practice
settings, opt-outs, signed unsubscribe tokens and a body-free delivery log. The
hourly `reminder-notifications` job sends PHI-free email for an upcoming visit,
a new portal message or an overdue follow-up booking, and only for a practice
that saved an enabled row. No real email was sent during this work. A verified
sending domain (SPF/DKIM/DMARC), a controlled-inbox test, and clinic/privacy
review of the wording and the no-login opt-out remain external gates. See
[clinic practice workflows](./clinic-practice-workflows.md#reminder-email-policy-0109)
and [scheduled jobs](./ops/cron-jobs.md#reminder-email-job).
