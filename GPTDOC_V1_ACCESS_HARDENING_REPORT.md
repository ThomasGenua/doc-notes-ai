# GPTDoc V1 — Access-Control Hardening Report

Generated: 2026-09-18 18:26 UTC

## What changed

Server-side `requirePaidSubscription` is now required on clinical mounts:

- `/data/*` (patients, notes, appointments, etc.)
- `/rpc/*`
- `/storage/*`
- AI transcription
- clinical helper routes
- interop / dormant OSCAR routes

Auth, billing, account, admin remain reachable without a paid subscription.

`/auth/access-context` now returns `hasActiveSubscription`, `subscriptionStatus`, `subscriptionPlanKey`.

Frontend: unpaid doctors are redirected to Subscription (Settings still allowed). Clinical fetches only run when paid.

## ACCESS CONTROL (retested)

| State | Expected | Result |
|------|----------|--------|
| No authentication | 401 | PASS |
| Email unverified | blocked | PASS (prior + matrix) |
| Verified + no subscription | clinical 402; billing OK | PASS |
| Verified + inactive/canceled | clinical 402 | PASS |
| Active + PENDING | clinical 200 | PASS |
| Active + NEEDS_MORE_INFORMATION | clinical 200 | PASS |
| Active + VERIFIED | clinical 200 | PASS |
| Active + REJECTED | 403 | PASS |
| Active + SUSPENDED | 403 | PASS |

Automated retest counts: {'PASS': 20}

## PATIENTS

- Subscription enforcement: PASS (402 `subscription_required` without active paid plan)
- IDOR Doctor A/B: PASS (0 rows leaked)

## CONSULTATIONS / NOTES

- Notes create/retrieve gated by subscription: PASS
- Note IDOR: PASS
- Consultation/history tables use the same `/data` and `/rpc` gates

## ADMIN

- Dashboard / users / verifications / subscriptions / audit: PASS
- Set needs_more_information: PASS
- Doctor blocked from admin: PASS
- Subscription middleware not applied to admin routes (authenticate + requireSuperadmin only)

## STRIPE

- Configured: **no**
- Tested live: **no**
- Missing env: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRO_MONTHLY_PRICE_ID`, `STRIPE_PRO_YEARLY_PRICE_ID`
- Code expects monthly/yearly price IDs; pricing remains $50 / $550; no free trial
- Status: **BLOCKED — Stripe credentials required**

## EMAIL

- `MAIL_FROM`: set
- `MAIL_CAPTURE_DIR`: set (local capture works)
- `RESEND_API_KEY`: empty
- Admin recipients in code: segun@oodler.ca, thomas@oodler.ca
- Status: **BLOCKED for production delivery** (capture OK locally)

## AI

- Architecture: AI gateway (`AI_GATEWAY_URL` + `AI_GATEWAY_API_KEY`) for chat/transcription path; optional `OPENAI_API_KEY` / `DEEPGRAM_API_KEY` helpers in providers
- Configured: **no** (gateway URL/key empty; OpenAI/Deepgram absent)
- Paid gate: PASS (402 without subscription)
- Live test: **BLOCKED**

## WEBSITE

- Good signals: $50: src\pages\FAQ.tsx, src\pages\Landing.tsx, src\pages\Terms.tsx; $550: src\pages\FAQ.tsx, src\pages\Landing.tsx, src\pages\Terms.tsx; No free trial: src\pages\Landing.tsx; EMR Integration: src\pages\Landing.tsx; OSCAR Pro: src\pages\Landing.tsx, src\pages\OscarCallback.tsx; TELUS: src\pages\Landing.tsx
- Stale pricing strings ($12/$40/$440/Start free/Free plan): free plan in src\pages\FAQ.tsx, src\pages\Landing.tsx, src\pages\Terms.tsx
- “No free trial” wording may appear as negation (acceptable)

## BUILDS

- Frontend typecheck: PASS
- Frontend production build: PASS
- Server typecheck: PASS
- Server production build: PASS

## Launch readiness

**Not production-ready** until Stripe, Resend, and AI gateway credentials are supplied and re-tested.

Local only — not pushed.
