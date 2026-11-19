# IMPLEMENTATION — missing-functionality review for doc-notes-ai

## Summary

The attached missing-functionality review does **not** reflect the current
state of this worktree. It was generated against an earlier checkout. On the
current branch `feat/missing-functionality-2026-11-18` (HEAD `95f3c595`), every
item the review lists as "stubbed", "removed", "dropped", or "unwired" is
already implemented and covered by tests. The merge history confirms the
relevant work landed before this task began:

- `f3fa6286` — auto-fire order bundles
- `251ecf48` — order bundles, requisitions, referrals
- `95f3c595` — billing checkout + clinic accounts

Because the "gaps" the review describes are already built, and the two genuine
remaining gaps require a real vendor/installation or an operator
data-boundary decision (which the hard rules forbid faking), **no production
code was changed**. Faking implementations here would mean either bypassing the
PHI data-boundary control or returning "success" from endpoints that cannot
perform the work — both explicitly forbidden.

## Evidence per review item

### Priority 1 — "stubbed" features

| Review claim | Actual state |
|---|---|
| AI provider/fallback registry stubbed (`ai/registry.ts`) | Fully implemented: `server/src/ai/registry.ts` (function specs, prompt/data-driven), `ai/routes.ts` (auth, consent, disclosure-audit, spend gates), `ai/boundary.ts` (data-boundary refusal). One declared-but-unused fallback in `ai/providers.ts` → deferred (see below). |
| Stripe billing minimal/disabled | Fully implemented: `server/src/billing/{stripe,subscription-routes,subscription-sync,entitlements,access,plans}.ts` + webhook signature verification and tests. |
| Telehealth/Jitsi stubbed | Fully implemented: `server/src/clinical/{telehealth,jitsi-token}.ts` (signed room tokens, PHI-disclosure audit) + tests. |

### Priority 2 — "unwired/deprecated" workflows

| Review claim | Actual state |
|---|---|
| Order sets/requisitions pared back (`0084` "dropped") | Present and wired: `src/components/medical/{OrderSetFireDialog,RequisitionDialog}.tsx`, `src/lib/{orderSetAutoFire,requisition}.ts`, migration `0084_lab_requisitions.sql`. |
| Clinic planning / pre-chart removed (`0085` "removed") | Present and wired: `src/components/medical/{ClinicPlanCard,PreChartQueue}.tsx`, `src/lib/{clinicPlan,preChart}.ts`, migration `0085_clinic_plan.sql`. |
| Patient data requests stripped (`0083`) | Present and wired: `src/components/medical/PatientDataRequestsPanel.tsx`, `server/src/clinical/patient-export.ts`, migration `0083_patient_data_requests.sql`. |

### Priority 3 — "production readiness" gaps

| Review claim | Actual state |
|---|---|
| Monitoring/backups removed | Present: `deploy/{monitor,check-realtime}.mjs` (+ tests), `deploy/provision-backup-bucket.sh`, `server/scripts/{backup,restore}.sh`, uptime check documented. |
| Provincial compliance trimmed | Present with tests: `src/lib/{provinces,privacyRules,healthCard}.ts` and matching unit tests. |

## Genuine remaining gaps (deferred, not faked)

1. **Live OSCAR note write-back** — `server/src/oscar/routes.ts` returns `501
   live_schema_unverified` for live integrations. This is honest: the live
   `oscar_rest_v1` payload contract can only be verified against a real OSCAR
   Pro installation. Deferred (vendor qualification).
2. **Multi-provider AI failover** — `server/src/ai/providers.ts` declares the
   fallback but nothing imports it. Wiring it would send PHI to a second
   processor not covered by the `AI_GATEWAY_URL` data-boundary assessment.
   Deferred (operator assessment of the additional processor).

Full detail in [`NEEDS_THOMAS.md`](./NEEDS_THOMAS.md).

## How to run tests

- Server (unit/integration, Node test runner; DB-backed tests require
  `DATABASE_URL`):
  ```bash
  cd server && npm test
  ```
- Server typecheck:
  ```bash
  cd server && npm run typecheck
  ```
- Frontend (Vitest + diagnostics):
  ```bash
  npm test
  npm run typecheck
  ```
- E2E (Playwright):
  ```bash
  npm run test:e2e
  ```

## Files changed

- `NEEDS_THOMAS.md` — deferred items and why they need Thomas.
- `IMPLEMENTATION.md` — this file.

No source or test files were modified.

## Round 3

Round 3 implements the round-2 review's code-completable items — the three
live "fake success" paths and the localStorage-only reminder settings.

### What was fixed

1. **Eligibility no longer fabricates coverage.** `server/src/clinical/eligibility.ts`
   removed the mock that invented copays/deductibles/coinsurance and a random
   group number and returned `success: true`. The route now answers `503`
   ("no clearinghouse configured", `success: false`, `status: 'unknown'`) when
   `ELIGIBILITY_CLEARINGHOUSE_URL` is unset, and `501` (configured but the
   EDI 270/271 adapter is not built) otherwise. It can never return fabricated
   benefit fields or `success: true`. `BatchEligibilityView.tsx` dropped the
   now-dead "Sample data" banner and `data?.simulated` handling.

2. **Reminders are marked 'sent' only after a real send.**
   `server/src/clinical/reminders.ts` no longer simulates a send. It resolves a
   provider per channel (`server/src/clinical/reminder-provider.ts`: email via the
   existing Resend mailer only when `RESEND_API_KEY` is set, SMS always null
   until a provider is wired) and, with no provider, marks the reminder
   `failed` (never `sent`) and answers `503` with `success: false`. A refused
   send marks `failed` and answers `502`; only a provider-accepted message marks
   `sent`. `AppointmentRemindersView.tsx` now surfaces the refusal reason
   ("Not sent — no provider configured") instead of a generic failure.

3. **The fake "queued" toast is gone.** `NoShowRiskView.tsx`'s `Remind` button —
   whose handler did nothing but fire `toast.success("Targeted reminder queued…")`
   — was removed along with its dead imports.

4. **Reminder settings persist server-side.** `ReminderSettingsView.tsx` no longer
   writes `localStorage['reminder_settings']`; it loads/saves through
   `GET/POST /clinical/reminder-settings`, backed by the new
   `physician_reminder_settings` table (`server/migrations/0086_reminder_settings.sql`)
   with RLS + grants, so a future reminder job can read them.

### Tests added

- `server/src/clinical/eligibility.test.ts` — no provider ⇒ 503, no
  `success: true`, no fabricated fields; input validation; auth required.
- `server/src/clinical/reminders.test.ts` — no provider ⇒ `failed` + 503 (never
  `sent`); provider-accepted ⇒ `sent`; provider-refused ⇒ `failed` + 502; no
  contact ⇒ `failed`; settings round-trip, validation, auth.
- `src/components/medical/NoShowRiskView.test.tsx` — no "Remind" button, no
  "queued" claim.
- `src/components/medical/ReminderSettingsView.test.tsx` — loads from and saves
  to the API, never localStorage; a failed save is not reported as saved.

`src/lib/viewReadiness.ts` was updated: `reminder-settings` moved from `demo`
(localStorage-only) to `unreviewed` (persisted, but no consuming job yet), and
`batch-eligibility` now notes the honest refusal.

### Deferred (see NEEDS_THOMAS.md "round 3")

The clearinghouse adapter, SMS provider, Resend key, and the reminder cron all
need a real vendor/account and were not faked.

### How to run tests

Same as above. The server tests are DB-gated and skip without `DATABASE_URL`
+ `JWT_SIGNING_KEY`; with a migrated database they run under `cd server && npm test`.
Frontend: `npm test` (the two new component tests run under Vitest).
