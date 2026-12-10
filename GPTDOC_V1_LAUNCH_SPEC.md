# GPTDoc V1 Launch Spec (authoritative for this task)

Work in the EXISTING repo. Do not rebuild from scratch. Do not discard useful existing work. Review thoroughly first.

## Product
AI clinical documentation for doctors (NOT an EMR). Core flow: consult → record/transcribe → AI note → review/edit → finalize → history.

## CRITICAL ACCESS MODEL (overrides checklist items that conflict)
Email verification and an active or trialing subscription on the account’s own plan grant GPTDoc application access.
Professional verification PENDING does NOT block clinical use.
Show persistent non-blocking banner: "Profile verification pending" with copy that they can continue using GPTDoc while credentials are reviewed.
SUSPENDED overrides and blocks access.
Without an active or trialing subscription, block paid clinical functionality (billing/account pages OK).
Enforce server-side. Each new subscriber gets one card-required trial per account.

Onboarding:
1. Create account
2. Verify email
3. Choose a plan and enter a card at Stripe Checkout
4. Trialing or active subscription → plan access granted
5. Submit professional verification → PENDING
6. Admin reviews → VERIFIED / REJECTED / NEEDS_MORE_INFORMATION / SUSPENDED
Five-day period is admin SLA only — do NOT auto-revoke, convert to free, delete, or suspend after 5 days. Trigger admin visibility/reminders for stale pending apps.

## Verification
Collect: legal name, country, province/state, regulator, licence #, specialty, practice/hospital, contact as appropriate; secure doc upload when needed. Statuses: PENDING, VERIFIED, REJECTED, NEEDS_MORE_INFORMATION, SUSPENDED. Audit every status change (account ID, admin ID, previous/new status, timestamp, note).

Admin emails on new verification submission (idempotent): segun@oodler.ca AND thomas@oodler.ca — doctor name, email, country, region, regulator, licence, specialty, practice, subscription status, verification status, date, secure admin link. No clinical data.

## Admin panel (separate, server-enforced)
/admin, /admin/dashboard, /admin/users, /admin/verifications, /admin/organizations, /admin/subscriptions, /admin/system, /admin/audit, /admin/integrations
Dashboard metrics without clinical PHI. Verification queue with VIEW/VERIFY/REJECT/request more info/suspend. User search/suspend/reinstate. Least privilege — no casual patient chart browsing.

## Stripe
Doctor subscriptions cost CAD $79/month or CAD $790/year. Admin staff subscriptions cost CAD $56/month or CAD $560/year. First subscriptions have a seven-day trial. Stripe charges the selected plan automatically unless canceled before the trial ends.
Checkout, customer create/reuse, webhooks (signed, idempotent), local sync, Customer Portal, cancel, payment failure. Server-only secrets. Send the trial-ending reminder through the signed webhook. Stripe is the billing source of truth.

## Nav V1
Today (home), Schedule, Patients, Consultations, Notes, Notifications, More, Subscription, Settings.
AI contextual to consultation — not separate Voice Notes/SOAP/Evidence products.

## OSCAR / EMR
OSCAR Pro NOT part of launch. Remove from active V1 workflows. No OSCAR dependency for consults/onboarding. Preserve minimal future EMR integration layer only if clean. Website: "EMR Integration Ready" with OSCAR Pro and TELUS Health as examples — do NOT claim live/full integration.

## Website
Accurate GPTDoc positioning, Doctor and Admin staff CAD prices and card-required trial terms, EMR-ready messaging, no false claims.

## Security / data
Doctor isolation (IDOR tests). Minimal patient data. No secrets client-side. No clinical PHI in logs. Auth: email/password, verification, reset, secure cookies — no Google/demo/magic link reintroduction.

## Stack
React/Vite → Express → standalone PostgreSQL, PM2. No Docker unless already required. Safe migrations. Audit env vars.

## Commits
Logical groups: V1 cleanup; auth/access; verification/admin; Stripe; AI readiness; website/pricing/EMR messaging; security/db/deploy. Do not reset. Do not discard useful WIP already in the branch — review and complete it against this spec.

## Testing & report
Test onboarding, pending-access-with-banner, suspended block, Stripe test mode paths, admin queue/emails, IDOR, builds. Final report sections 1–14 from the user brief including blockers and launch readiness. Never claim untested things work.
