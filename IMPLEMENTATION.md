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
