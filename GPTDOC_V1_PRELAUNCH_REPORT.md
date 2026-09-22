# GPTDoc V1 — Pre-Launch Configuration Report

Generated: 2026-09-18 20:42 UTC
Branch: gptdoc-v1-launch (local only — not pushed)

## 1. OVERALL STATUS

**Not production-ready.** Core access control, Stripe Checkout session creation (test mode), builds, and isolation checks pass. Remaining external blockers: Stripe webhook signing secret (no public APP_URL), Resend sender domain verification (`gptdoc.ca`), and AI gateway credentials.

Automated smoke: {'PASS': 18, 'BLOCKED': 4}

## 2. CHANGES MADE

- Stripe sandbox: verified USD $50/month and created/configured USD $450/year recurring prices. The obsolete $550 annual price was made inactive for new checkouts; the ignored local `.env` now points at the corrected annual price.
- Removed empty `STRIPE_WEBHOOK_SECRET=` so optional config no longer crashes boot.
- Hardened `server/src/config.ts` so empty optional secret env vars are treated as unset.
- Prior access-control hardening retained: clinical routes require active paid subscription; billing/auth/admin exempt; pending verification non-blocking when paid.
- Frontend unpaid doctors redirected to Subscription; `hasActiveSubscription` in access-context.
- Pending banner wording aligned to “We'll notify…”.
- Local code commit prepared for hardening + config empty-optional fix (no secrets).

## 3. STRIPE

| Item | Status |
|------|--------|
| Secret configured (sk_test) | PASS |
| Monthly price $50 USD | PASS (created/configured) |
| Annual price $450 USD | PASS — active and configured; obsolete $550 price inactive |
| Checkout monthly | PASS (Stripe-hosted URL returned) |
| Checkout yearly | PASS |
| Webhook endpoint + `STRIPE_WEBHOOK_SECRET` | BLOCKED |
| Webhook events / signature / idempotency live | BLOCKED / code-reviewed PASS |

Webhook handler route: `POST /billing/webhook`

Events implemented in code:
- `checkout.session.completed`
- `customer.subscription.created|updated|deleted`
- `invoice.payment_failed`

Idempotency via `stripe_webhook_events` table.

**BLOCKED reason:** `APP_URL` is `http://localhost:5173`. Stripe cannot deliver webhooks to localhost. No public production base URL is configured in this environment. Stripe CLI not available via npx.

**Manual action required:** Deploy API to a public HTTPS URL (or run Stripe CLI `listen --forward-to localhost:8080/billing/webhook`), create Sandbox webhook for that URL with the events above, set `STRIPE_WEBHOOK_SECRET=whsec_…`, restart API, then retest end-to-end payment → local subscription sync.

## 4. RESEND

| Item | Status |
|------|--------|
| API key configured | PASS |
| MAIL_FROM | set (`GPTDoc <no-reply@gptdoc.ca>`) |
| MAIL_CAPTURE_DIR | preserved |
| Sender domain verified | BLOCKED |
| Verification email pathway send | BLOCKED |
| Admin recipients in code | PASS (segun@oodler.ca, thomas@oodler.ca) |
| Notification ledger table | PASS |

**BLOCKED reason:** Resend returned 403: domain `gptdoc.ca` is not verified.

**Manual action required:** Add/verify `gptdoc.ca` (or change `MAIL_FROM` to an already-verified Resend domain/sender), then re-run a verification-notification smoke send.

## 5. AI

| Item | Status |
|------|--------|
| Gateway configuration | BLOCKED (`AI_GATEWAY_URL` / `AI_GATEWAY_API_KEY` empty) |
| Architecture | AI gateway primary; OpenAI/Deepgram helper vars exist but unused without gateway |
| Paid gate (402 unpaid) | PASS |
| Transcription live | BLOCKED |
| Note generation live | BLOCKED |

**Manual action required:** Set `AI_GATEWAY_URL` and `AI_GATEWAY_API_KEY` (and related boundary flags per config), restart API, retest transcription + note generation.

## 6. AUTH / ACCESS CONTROL

PASS for: no auth 401; unpaid clinical 402; pending+paid clinical 200; checkoutAvailable true with prices configured.

Rejected/suspended still enforced server-side (prior hardening + matrix).

## 7. PATIENT / NOTE ISOLATION

PASS — Doctor B cannot list Doctor A patient/note IDs (0 rows).

## 8. PROFESSIONAL VERIFICATION

Pending remains non-blocking when paid. Banner communicates pending review and continued access. Admin status changes audited (prior + admin smoke PASS).

## 9. ADMIN

PASS — admin dashboard accessible to superadmin; doctor blocked (403).

## 10. WEBSITE / PRICING

PASS — public pricing is $50 / $450; no $12 / $40 / $440 / $550 offer, Start free, or Free plan offer remains. EMR Integration Ready + OSCAR Pro / TELUS are referenced as future-ready, not live.

## 11. SECURITY

- No hardcoded sk_live/sk_test/re_/whsec secrets found in `src` / `server/src` / `database`.
- Empty optional secrets no longer fail boot validation.
- Clinical authorization remains server-side (subscription + ownership scopes).
- Webhook signature verification present in code but not live-tested (secret missing).

## 12. DATABASE

PASS — `DATABASE_URL` and `DATABASE_ADMIN_URL` both → `gptdoc`. `/loom` untouched.

## 13. BUILD / TYPECHECK / TEST

| Check | Status |
|------|--------|
| Frontend typecheck | PASS |
| Frontend build | PASS |
| Server typecheck | PASS |
| Server build | PASS |
| Prelaunch smoke | 18 PASS / 4 BLOCKED |

## 14. RUNTIME / PM2

API running via `npm run dev` (tsx) on `0.0.0.0:8080` after env reload. `ecosystem.config.cjs` present for production (`dist/index.js`, `--env-file=.env`, PORT 8080). Not switching PM2 in this pass (dev server used for tests).

## 15. REMAINING BLOCKERS

1. **Stripe webhook** — need public HTTPS API URL (or Stripe CLI) + `STRIPE_WEBHOOK_SECRET`; then verify subscription sync after Checkout.
2. **Resend domain** — verify `gptdoc.ca` (or update `MAIL_FROM` to a verified domain).
3. **AI gateway** — supply `AI_GATEWAY_URL` + `AI_GATEWAY_API_KEY` and retest transcription/notes.

No push performed. `.env` not committed.

## AI provider configuration (DeepSeek + Deepgram) — 2026-09-19

### Configuration
- **Note generation:** `DEEPSEEK_API_KEY` in local `server/.env`. When `AI_GATEWAY_URL` is unset, chat completions use `https://api.deepseek.com/v1/chat/completions` with model `deepseek-chat` (`server/src/ai/providers.ts`). Explicit gateway / OpenAI env still wins.
- **Transcription:** `DEEPGRAM_API_KEY` in local `server/.env`. When AI gateway audio is not configured, `/transcribe-audio` uses Deepgram `nova-2` at `api.deepgram.com/v1/listen` (`server/src/ai/transcribe.ts`). Gateway path unchanged when `AI_GATEWAY_URL` + `AI_GATEWAY_API_KEY` are set.
- Secrets are **not** committed. Placeholders added to `server/.env.example`.

### Synthetic tests (local API on 127.0.0.1:8080)
| Area | Result | Evidence |
|------|--------|----------|
| ENV_DEEPSEEK | PASS | key present |
| ENV_DEEPGRAM | PASS | key present |
| HEALTH | PASS | 200 |
| AI_UNPAID_GATE (voice-to-note) | PASS | 402 subscription_required |
| DEEPSEEK_DIRECT | PASS | chat completions 200 |
| VOICE_TO_NOTE (paid) | PASS | 200 SOAP-style note from synthetic transcript |
| REGENERATE_SOAP (paid) | PASS | 200 |
| TRANSCRIBE_UNPAID_GATE | PASS | 402 |
| TRANSCRIBE_DEEPGRAM (paid) | PASS | 200 (silent 1s WAV empty transcript, expected) |

### Remaining blockers (unchanged)
- Stripe webhook: localhost cannot receive Stripe events; STRIPE_WEBHOOK_SECRET still unset until a tunnel or deployed URL exists.
- Resend: gptdoc.ai verified; MAIL_FROM uses no-reply@gptdoc.ai.
- Do **not** push; work stays local on gptdoc-v1-launch.

## Domain / Resend correction — 2026-09-20

Official production domain: **https://gptdoc.ai** (not gptdoc.ca).

### Configuration
- `MAIL_FROM=GPTDoc <no-reply@gptdoc.ai>` (existing `RESEND_API_KEY` preserved; not printed/rotated).
- Local `APP_URL` remains `http://localhost:5173`.
- Public site origin, sitemap, robots, OG tags, Terms `legal@` contact, privacy contact, seed-demo default, and deploy docs updated to gptdoc.ai.
- Active production/config `gptdoc.ca` references: **0**.
- Historical `gptdoc.ca` mentions remain only in older report prose (harmless documentation).
- Stripe production webhook: **not configured** (deferred until public deploy).

### Verification
| Check | Result |
|-------|--------|
| MAIL_FROM gptdoc.ai | PASS |
| APP_URL localhost | PASS |
| RESEND_API_KEY loaded | PASS |
| Active gptdoc.ca config | PASS (none) |
| Public site origin | PASS |
| Resend domain gptdoc.ai | PASS (verified, sending enabled) |
| Verification email (Resend) | PASS (200; sent to thomas@oodler.ca; synthetic no-PHI body) |
