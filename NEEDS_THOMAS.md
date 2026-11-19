# NEEDS_THOMAS — deferred items

Items that cannot be completed in-repo because they require real vendor
accounts, credentials, installations, or an operator decision. None were
faked: unconfigured paths stay honest (queue + `503`), and the one `501` is
kept because the work it gates genuinely cannot be done here.

## Code-level gaps that need an external party (not safe to wire in-repo)

- **Live OSCAR note write-back is a stub** — `server/src/oscar/routes.ts`
  (`POST /oscar/notes/:noteId/send`, ~line 723) returns `501
  live_schema_unverified` for any live integration, because the live
  `oscar_rest_v1` note payload contract has never been verified against a real
  OSCAR Pro installation. Test-mode sync is fully implemented. Finishing it
  needs an authorized clinic OSCAR installation to qualify the adapter and
  confirm the payload schema — a vendor/sandbox sign-off, not code.

- **AI provider fallback is declared but not wired** — `server/src/ai/providers.ts`
  declares a DeepSeek/Anthropic multi-provider fallback
  (`isProviderAvailabilityFailure`, `anthropicApiKey`,
  `anthropicMessagesUrl`, `anthropicModel`, `AI_CHAT_TIMEOUT_MS`,
  `AI_ASSISTANT_TIMEOUT_MS`) that **nothing imports**. Wiring a second
  processor into `ai/routes.ts` would send PHI to `api.anthropic.com` outside
  the single-gateway data-boundary assessment in `ai/boundary.ts`
  (`AI_DATA_BOUNDARY_ACKNOWLEDGED` covers `AI_GATEWAY_URL` only). Enabling
  real failover needs an operator data-boundary assessment of the additional
  processor and a deliberate switch — deliberately not wired so the boundary
  is not bypassed.

## Live integrations that need real keys / accounts

- **Stripe checkout** — needs `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, the
  individual price IDs, and the CAD 45/clinician/month clinic price created in
  Stripe with quantity changes allowed in the customer portal
  (roadmap line 32). Webhook verification, entitlements, and subscription sync
  (`server/src/billing/`) are all implemented and unit-tested.
- **Email (Resend)** — needs `RESEND_API_KEY`. Mailer is implemented and fails
  loudly when unconfigured.
- **Self-hosted Jitsi** — needs a JWT-secured deployment
  (`JITSI_DOMAIN`/`JITSI_JWT_APP_ID`/`JITSI_JWT_APP_SECRET`). Token minting and
  PHI-disclosure audit are implemented (`server/src/clinical/telehealth.ts`).
- **Outbound HL7 lab interface** — needs `LAB_INTERFACE_URL`/`LAB_INTERFACE_KEY`.
- **Outbound fax (srfax)** — needs `FAX_PROVIDER` + credentials and a signed
  service agreement.
- **Live OAuth (Google)** — needs a production OAuth client/redirect; code paths
  exist and are exercised against a stubbed token exchange in tests.

## Operational / deployment actions

- **Live server redeploy** — the deployed API is behind; migrations
  `0078`–`0085` (health cards, smart phrases, fee schedule, privacy breaches,
  trial/meter, patient data requests, lab requisitions, clinic plan) apply on
  the next deploy (roadmap lines 7, 51, checklist v2).
- **Live sign-up test** (Canada + province, US + state) and native-speaker
  translation review (roadmap lines 9, 51).
- **Turn on OHIP Claims / Fee Schedules / Privacy Records** for pilot doctors
  after the live update and live test (roadmap line 52, checklist v2 8–10).
- **Monitoring secrets** — set `MONITOR_APP_URL` / `MONITOR_API_URL` /
  `MONITOR_WEBHOOK_URL`, run `deploy/monitor.mjs` from a second machine, send a
  test alert (roadmap line 34).
- **Backup bucket provisioning + schedule** — `server/scripts/backup.sh`,
  `restore.sh`, and `deploy/provision-backup-bucket.sh` exist; they need bucket
  credentials and a scheduler (roadmap lines 33–36).
- **Security scans** — separate session (roadmap line 36, issue #20).

## Decisions that need an operator (no code yet, on purpose)

- **Prescription refill policy** — whether physicians may record a refill
  needs a database UPDATE policy on `prescriptions`; deliberately not added
  (roadmap line 16).
- **BC e-consult / AB & QC group visit fee codes** — not found in published
  sources; a decision/research item (roadmap line 18).
- **96 pilot-gated screens** — still unreviewed behind `src/lib/viewReadiness.ts`
  (roadmap line 15); a review task, not a code gap.

## NEEDS-THOMAS (round 3)

The code-completable fake-success fixes are done in-repo (see IMPLEMENTATION.md
"Round 3"). These remain blocked on a real external party and were not faked:

- **Eligibility clearinghouse (EDI 270/271)** — `POST /clinical/verify-eligibility`
  now refuses honestly (503 / 501) rather than fabricating coverage. It stays
  unusable until a clearinghouse (Availity, Change Healthcare, …) is contracted,
  a PHI-holding agreement is in place, and the adapter that speaks 270/271 is
  built. `ELIGIBILITY_CLEARINGHOUSE_URL` is the config gate, but no adapter
  exists behind it yet.
- **SMS reminder provider** — `send-reminder` refuses (503) for SMS because no
  provider is wired. A Twilio (or equivalent) account + key is needed to add a
  real SMS adapter in `server/src/clinical/reminder-provider.ts`.
- **Email reminder provider** — email reminders are served by the existing
  Resend mailer, so they work only once `RESEND_API_KEY` is set (already listed
  above under "Live integrations"). Until then email sends also refuse honestly.
- **Reminder delivery cron** — settings now persist server-side
  (`physician_reminder_settings`, migration 0086) where a job *can* read them,
  but no reminder job is scheduled. Adding one is safe only after a send
  provider exists; until then the scheduled job would only mark reminders
  'failed', which the on-demand route already does.

