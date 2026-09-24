# Incident and privacy-breach response

This is the executable technical procedure. It is not legal advice and does
not decide whether GPTDoc is a health information network provider (HINP).
Before production, the clinic must name the privacy officer, incident lead,
legal contact, infrastructure contact, and vendor escalation contacts below.

| Role | Name | 24-hour contact |
|---|---|---|
| Incident lead | **REQUIRED** | **REQUIRED** |
| Privacy officer | **REQUIRED** | **REQUIRED** |
| Clinic custodian contact | **REQUIRED** | **REQUIRED** |
| Legal/privacy counsel | **REQUIRED** | **REQUIRED** |
| Hosting / AI / storage vendors | **REQUIRED** | **REQUIRED** |

## First response

1. Open an incident record outside GPTDoc. Record UTC time, reporter, affected
   deployment and the facts known; do not copy chart content into chat or an
   issue tracker.
2. Preserve evidence before changing it: export container logs, Caddy access
   logs, the relevant `audit_logs` chain, login-attempt counts and cloud control
   plane events. Record hashes and who took each copy.
3. Contain the path:
   - stolen session: revoke the session and reset that account's credentials;
   - leaked API/cron credential: rotate only that credential;
   - AI gateway concern: unset or rotate `AI_GATEWAY_URL` / API keys and restart
     the API (the former `AI_DATA_BOUNDARY_ACKNOWLEDGED=false` kill-switch is no longer enforced);
   - database concern: remove public/network access before changing data;
   - backup credential concern: revoke its write credential without deleting
     object-locked history.
4. Do not destroy the host, wipe logs, delete accounts or restore a backup until
   the incident lead confirms evidence has been preserved.

## Determine scope

- Which patient identifiers or encounter content were accessed, changed,
  transmitted or unavailable?
- Which accounts, source addresses and sessions were involved?
- Did data leave Canada or reach an unapproved processor?
- Did audit-chain verification report a break or fork?
- Is clinical record integrity affected? If yes, the clinical lead decides how
  clinicians are warned and how corrections are entered; never silently rewrite
  a signed note.
- Can the same path still be used?

Use `server/scripts/restore-drill.sh` on the recovery host when backup integrity
is in question. A successful restore is evidence of recoverability, not evidence
that no disclosure occurred.

## Notification and reporting

The privacy officer and counsel determine whether and when to notify affected
individuals, custodians, the Information and Privacy Commissioner of Ontario,
law enforcement, insurers and vendors. Record that decision and its basis.
If GPTDoc is acting as a HINP, include the HINP-to-custodian duties explicitly.
Do not invent a notification deadline in code; the legal classification and
facts of the incident determine it.

## Recovery

1. Close the exploited path and test the exact failure against staging.
2. Rotate affected credentials. JWT signing-key rotation signs every user out;
   record that operational consequence before doing it.
3. Restore only to a clean environment and run the structural, RLS, row-count
   and audit-chain checks in `restore.sh`.
4. Have a clinician verify representative charts before reopening traffic.
5. Increase monitoring for recurrence and record when normal monitoring resumes.

## Afterward

Write a blameless timeline, root cause, patient/clinic impact, notification
record, evidence locations, and corrective actions. Add a regression test for
the technical path. The incident lead and privacy officer both sign closure.
