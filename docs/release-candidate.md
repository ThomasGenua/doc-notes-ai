# GPTDoc release candidate — stop adding features

The product work for a **scribing-focused Ontario solo-clinician pilot** is in the repository. `main` is **not** pilot-ready until this sequence passes. Do not add further medical modules (intake, imaging, labs, billing, fax, telehealth, multi-provider) until it does.

> **Scope exception — Ontario integrations (post-pilot roadmap, built early).**
> Four Ontario-facing modules exist beyond the pilot scope, all gated out of the
> pilot by `viewReadiness` (`unreviewed`) and honest about their own limits:
>
> - **OHIP claims → MC EDT file** (`ohip-claims` view, `server/src/billing/`):
>   claims validated (health-number mod-10, fee-code shape), batch file
>   generated deterministically with its SHA-256 on a ledger. Generating is
>   not submitting — the clinician uploads through GO Secure and attests, the
>   same two-step as the EMR handoff. **The v03 layout is not
>   conformance-tested**; the first real batch must go through the MC EDT test
>   environment.
> - **EMR export profiles** (`src/lib/emrExportProfiles.ts`): per-EMR note
>   formatting + filing steps for OSCAR Pro, PS Suite, Accuro, Med Access on
>   the existing handoff ledger. Formatting, not an interface.
> - **Outbound fax** (`server/src/fax/`): provider adapter (SRFax-shaped),
>   fail-closed when unconfigured (jobs stay `queued`, route answers 503),
>   PHI disclosure recorded before anything leaves. Needs a contracted,
>   Canada-resident provider before real referrals.
> - **OLIS/HRM parsing** (`src/utils/hl7Parser.ts`): multi-OBR ORU batches and
>   MDM document messages parse and import; live OLIS/HRM delivery still
>   requires provincial/OntarioMD enrolment. **PrescribeIT** is a stated
>   status (`not_onboarded`), not a mock — interim path is print/fax.
>
> None of this loosens the sequence below; the pilot still ships scribing.

> **Scope exception — video and phone visits on the pilot screens (owner's
> request).** A visit can be booked as a video or phone visit, a video visit
> keeps the https meeting link the clinician pastes and opens it from today's
> lists, the scribe's recording source follows the visit, and an unsigned note
> takes a clinician-confirmed virtual-visit paragraph. The call stays on the
> clinic's own platform: no video service is added, the Telehealth screen stays
> `unreviewed`, and the public offer still claims no telehealth.

> **Scope exception — patient-free Research (owner's request, 2026-10-29).**
> The [Research workspace](./research-hub.md) exposes existing research/library
> workflows independently of a patient chart and adds private saved questions,
> on-demand evidence review, manual comparisons and a personal learning journal.
> Synthetic technical checks do not confer clinical approval, accredited credits
> or pilot readiness. No additional clinical AI is enabled. The operational and
> legal release sequence below remains required.

## Immediate (this change set)

1. **Green CI**
   - Generated types must match applied migrations (`npm run check:types` in `server/`).
   - `storage/config.test.ts` must not import configuration before test env vars exist (ESM static imports hoist).
   - Refresh-token reuse must not revoke the session family on ordinary multi-tab / network-retry traffic. In-window unused refreshes **resume** without rotation; reuse within `REFRESH_REUSE_GRACE_SECONDS` (default 15) mints a successor without family revoke; reuse after the grace window still revokes (theft).
2. **Protect `main`** — configured with GitHub classic branch protection:
   required PRs, up-to-date branches, one approval, stale-review dismissal,
   admin enforcement, and the six CI job checks plus CodeQL `Analyze`. See
   [protect-main.md](./protect-main.md) for verification and the remaining
   code-scanning limitation.
3. **Honest public offer** — landing, sitemap, robots, and canonical URLs describe an Ontario-first ambient documentation companion. Production origin is `https://gptdoc.ai` (override with `VITE_PUBLIC_SITE_URL`). HIPAA BAAs, GDPR contracts, paid plans, multi-provider practices, telehealth, 24/7 support, and AI diagnosis/treatment are **not** claimed. `/find-care` is a doctor directory. The symptom checker is not on that page, and `POST /public/symptom-checker` stays refused unless `PUBLIC_SYMPTOM_CHECKER_ENABLED=true`.

Use [the pilot release report](./pilot-release-report.md) to retain one
candidate-bound packet. It runs the existing local checks, preserves their
coverage limits and combines them with recorded external evidence. It does not
turn an Actions budget failure into a code failure or a local pass into hosted
approval. Restoring capacity and protecting `main` remain owner actions.

## Before real patients (this VM cannot complete)

Follow the [deployment guide](./deployment.md) on the **Canadian production host**
and record the [pilot acceptance checks](./pilot-acceptance.md#operational-acceptance).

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
   - Acceptance thresholds are defined in `server/src/release/pilot-acceptance.ts` (re-exported by `src/lib/pilotAcceptance.ts`) and printed by the report.
   - Do not recruit live partners until synthetic encounters pass and OQ/legal above are signed.

## Tracker cleanup

See [tracker.md](./tracker.md) for the actual GitHub issue mapping. Earlier
versions of this document incorrectly reused issue #10 for record integrity
and #36 for encounter continuity; the GitHub issues concern billing jurisdiction
and authentication rate limits respectively.

Deployment and scheduling remain [operational](./ops/deployment-checklist.md)
[checklists](./ops/cron-jobs.md), not new medical modules. Clinical AI remains
disabled outside its approved scope. Hosted CodeQL analysis runs and its check
is required on `main`, but this private personal-account repository does not
have code scanning enabled: GitHub returns HTTP 403 and the SARIF remains an
Actions artifact rather than appearing in the Security tab. Issue #20 remains
blocked on an eligible GitHub Code Security plan (or a deliberate repository
visibility/ownership decision); do not attest the code-scanning release gate
until result upload is confirmed.

# Multilingual release evidence requirement

Before qualifying the multilingual scribe, run **Language release evidence**
against the exact captured candidate SHA and the independently reviewed evidence
commit. All 13 synthetic cases must pass screening and qualified review with
matching output/request hashes. Missing evidence blocks language qualification;
unit tests and translated interface labels are not clinical evidence. See
`docs/clinical-workflow-hardening.md` for capture authorization, limitations and
the offline release command. This checklist does not configure an external
deployment gate or authorize paid model calls.
