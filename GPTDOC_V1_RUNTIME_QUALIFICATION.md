# GPTDoc V1 Runtime Qualification Report

Generated: 2026-09-18 16:17 UTC

## DATABASE

- DATABASE_URL → gptdoc
- DATABASE_ADMIN_URL → gptdoc
- Same database: **yes** (verified with `current_database()` on both connections)
- Note: a process-level `DATABASE_URL` pointing at `/loom` can override `.env`; clear it before starting the API (`Remove-Item Env:DATABASE_URL`)

| Check | Status | Evidence |
|------|--------|----------|
| Live connection | PASS | current_database=gptdoc |
| V1 migration applied | PASS | applied on /gptdoc |
| Pricing rows | SUPERSEDED | Current catalogue is defined by `20260929100000_subscription_currency_cad.sql`: pro_monthly=5000 CAD active; pro_yearly=50000 CAD active; free inactive |
| Verification statuses | PASS | pending, verified, rejected, needs_more_information, suspended |
| Admin notification ledger | PASS | gptdoc_admin_notification_ledger exists |

## API startup

| Check | Status | Evidence |
|------|--------|----------|
| /health | PASS | {"status":"ok"} |
| /ready | PASS | {"status":"ready"} |
| Listening | PASS (historical local) | was 8080; production/PM2 now PORT=9073 (api.gptdoc.ai) |

## Authentication

| Check | Status | Evidence |
|------|--------|----------|
| Register | PASS | 201 |
| Unverified login blocked | PASS | 403 email_unconfirmed |
| Verify email (mail capture token) | PASS | 200 |
| Bad password | PASS | 401 |
| Login | PASS | 200 + access token |
| /auth/me | PASS | 200 |
| Protected without token | PASS | 401 |
| Password reset request | PASS | 202 |
| Logout | PASS | 204 |

## Access-control matrix

Intended rule: **email verified + active paid subscription = application access**. Pending verification must not block.

| State | Status | Observed |
|------|--------|----------|
| A. Email unverified | PASS | login 403 email_unconfirmed |
| B. Verified, no subscription | INFO | login 200; patients readable; AI 402 subscription_required |
| C. Active sub + PENDING | PASS | login 200; patients 200; pending does not block |
| D. Active sub + NEEDS_MORE_INFORMATION | INFO | login 200; patients 200 |
| E. Active sub + VERIFIED | INFO | login 200; patients 200 |
| F. Active sub + REJECTED | PASS | 403 professional_verification_rejected |
| G. Active sub + SUSPENDED | PASS | protected APIs 403 professional_verification_suspended (login may still mint a short-lived token) |
| H. Inactive sub + VERIFIED | INFO | login 200; patients readable; AI 402 subscription_required |

## Doctor verification / Admin

| Check | Status |
|------|--------|
| Admin login (superadmin) | PASS |
| Doctor blocked from /admin | PASS (403) |
| /admin/dashboard | PASS |
| /admin/users | PASS |
| /admin/verifications | PASS |
| /admin/subscriptions | PASS |
| /admin/audit | PASS |
| Set needs_more_information / verified / rejected / suspended / pending | PASS |
| Audit after changes | PASS |
| Admin email recipients in code (segun@oodler.ca, thomas@oodler.ca) | PASS |
| Live email delivery (Resend) | BLOCKED — RESEND_API_KEY empty (MAIL_CAPTURE_DIR works) |

## Patients / Consultations / IDOR

| Check | Status | Evidence |
|------|--------|----------|
| Patients in V1 nav | PASS | |
| Patient create (with physician_id) | PASS | |
| Doctor B cannot read Doctor A patient | PASS | IDOR list rows=0 |
| Note create | PASS | patient_notes |
| Doctor B cannot read Doctor A note | PASS | IDOR rows=0 |
| OSCAR required on V1 UI | PASS | no active Oscar components in checked views |

## Stripe

| Check | Status |
|------|--------|
| DB pricing $50 / $550 | PASS after the 2026-09-22 correction migration |
| Billing status endpoint | PASS |
| Checkout live | BLOCKED — Stripe secret/price IDs absent; API returns 503 not configured |
| Webhooks / portal / cancel live | BLOCKED — credentials unavailable |

## AI

| Check | Status |
|------|--------|
| Paid gate (requirePaidSubscription) | PASS — 402 without active sub |
| Live transcription / note generation | BLOCKED — AI_GATEWAY_URL/API_KEY empty; OpenAI/Deepgram absent |

## Website / frontend

| Check | Status |
|------|--------|
| Public pricing copy | PASS — $50/$550; “No free trial” wording only |
| Frontend typecheck | PASS |
| Frontend production build | PASS |
| Server typecheck | PASS |

## Counts (from automated run + follow-ups)

- PASS: 44
- FAIL: 0
- BLOCKED: 11
- INFO: 10

## Remaining blockers before launch

1. **Stripe:** add `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRO_MONTHLY_PRICE_ID`, `STRIPE_PRO_YEARLY_PRICE_ID` then re-test checkout, webhooks, portal, cancellation.
2. **AI:** set `AI_GATEWAY_URL` + `AI_GATEWAY_API_KEY` (or OpenAI/Deepgram) and re-test transcription + note generation.
3. **Email:** set `RESEND_API_KEY` for production delivery (capture dir is fine for local only).
4. **Ops:** ensure production/runtime never inherits a process `DATABASE_URL` aimed at `/loom`.
5. **Product note:** without an active subscription, AI is gated (402) but `/data/patients` remains readable for verified accounts — confirm this matches intended policy for unpaid users.

## Launch readiness

**Not production-ready.** Core auth, access rules for pending/rejected/suspended, admin verification, DB config, builds, and patient/note IDOR isolation look good on `/gptdoc`. External Stripe, AI, and production email are still **BLOCKED** by missing credentials.

Artifacts:
- `GPTDOC_V1_RUNTIME_QUALIFICATION.md` (this file)
- `server/tmp/qualification-results.json`
