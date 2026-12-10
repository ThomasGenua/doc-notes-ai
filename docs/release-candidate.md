# GPTDoc release candidate — stop adding features

The product work for a **scribing-focused Ontario solo-clinician pilot** is in the repository. `main` is **not** pilot-ready until this sequence passes. Do not add further medical modules (intake, imaging, labs, billing, fax, telehealth, multi-provider) until it does.

## Immediate (this change set)

1. **Green CI**
   - Generated types must match applied migrations (`npm run check:types` in `server/`).
   - `storage/config.test.ts` must not import configuration before test env vars exist (ESM static imports hoist).
   - Refresh-token reuse must not revoke the session family on ordinary multi-tab / network-retry traffic. In-window unused refreshes **resume** without rotation; reuse within `REFRESH_REUSE_GRACE_SECONDS` (default 15) mints a successor without family revoke; reuse after the grace window still revokes (theft).
2. **Protect `main`** — see [protect-main.md](./protect-main.md). This agent cannot apply rulesets.
3. **Public offer** — Doctor plans cost CAD $79 monthly or CAD $790 annually. Admin staff plans cost CAD $56 monthly or CAD $560 annually. Both include one card-required 7-day trial per account. Stripe charges the chosen plan unless the subscriber cancels before the trial ends. Production origin is `https://gptdoc.ai` (override with `VITE_PUBLIC_SITE_URL`). Claims about HIPAA BAAs, GDPR contracts, multi-provider practices, telehealth, 24/7 support and AI diagnosis/treatment remain outside this release.

## Before real patients (this VM cannot complete)

Follow [pilot-acceptance.md](./pilot-acceptance.md) on a **real Canadian host** with `deploy/qualify-production.sh --run`. A cloud agent VM is not that host.

4. **Operational qualification**
   - Production DNS and TLS
   - Canadian database and clinical object storage
   - Canadian or self-hosted AI, or an approved cross-border processing agreement
   - Encrypted immutable backup in another account
   - Restore drill on a separate host
   - Working password-reset email
   - External monitoring and a tested alert
   - Named privacy, incident, legal, and deployment owners (`deploy/ops-owners.env`)

5. **Legal decisions the repository cannot make** — [legal-signoff.md](./legal-signoff.md)
   - PHIPA / HINP classification
   - AI gateway and model-provider agreements
   - Data residency and encryption evidence
   - Encounter-audio and backup retention
   - Health Canada intended-use assessment
   - PIA and incident-response sign-off

6. **EMR-handoff ledger** (implemented in this change set)
   - Approving a note records `approved`. That is **not** proof the note reached the clinic EMR.
   - Clinician records `export_attempted` then `export_confirmed`.
   - Certified EMR remains the system of record during the pilot.

7. **Ten synthetic encounters, then 3–5 design partners**
   - Metrics already exist (`pilot_sessions`, `pilot-report.ts`).
   - Acceptance thresholds are in `src/lib/pilotAcceptance.ts` and printed by the report.
   - Do not recruit live partners until synthetic encounters pass and OQ/legal above are signed.

## Tracker cleanup

| Item | Status |
| --- | --- |
| #10 Record integrity | **Resolved** on `main` (`d649eb0`) — see [record-integrity.md](./record-integrity.md) |
| #36 Encounter continuity | **Resolved** on `main` — see [encounter-continuity.md](./encounter-continuity.md) |
| #16 Deploy | **Operational checklist** — [ops/deployment-checklist.md](./ops/deployment-checklist.md). Not a product feature. |
| #17 Cron | **Operational checklist** — [ops/cron-jobs.md](./ops/cron-jobs.md). Not a product feature. |
| #12 Clinical AI | Clinical decision functions remain **disabled** outside an approved pilot (`AI_CLINICAL_FUNCTIONS_ENABLED` + allowlisted models). Data-boundary acknowledgment is no longer a runtime halt. |
| #20 CodeQL | Workflow exists; **results must be enabled** in GitHub’s Security tab — [protect-main.md](./protect-main.md). |

See [tracker.md](./tracker.md).
