# Changelog

This file records what changes reach the **live** GPTDoc build and, just as
importantly, what was reviewed and deliberately left out.

Production runs the `gptdoc-v1-launch` line. `main` split from it on
2026-09-02 (`42616ce4`) and never received the V1 launch work, so `main` is
**not** merged into the live build. Fixes are ported by hand, one by one, onto a
branch cut from the exact commit production runs.

## [Unreleased] — AI provider failover and Ontario coding

- Clinical notes, assistant chat, chart OCR, pre-chart briefs and inbox triage can use OpenAI-compatible chat or Anthropic. Each transfer is audited. An availability failure can switch providers before any response is streamed to the clinician.
- Notes and coding suggestions use the Ministry’s OHIP diagnostic and physician fee tables. The physician confirms the suggestions. The Ontario workspace includes searchable official descriptors and source pages. Saved ICD-10 content retains its original identifiers and labels.
- The workspace applies practice jurisdiction at the view entry point as well as in navigation, including US claim, superbill, EDI and prior-authorization tools.

## [Unreleased] — Notes from written pages

Doctors and admin staff can photograph a written note or upload up to five page images. They can compare the transcription with each page, correct it, and structure it as an editable English SOAP draft. The note records its image/upload source. GPTDoc processes page images in memory and preserves unresolved readings for clinician review.

## [Unreleased] — Subscription trials

Doctor and Admin staff accounts can start one seven-day free trial when they enter a card for their first subscription. Stripe charges the selected monthly or annual CAD price when the trial ends unless the subscriber cancels beforehand. The Subscription page shows the trial end date and links to cancellation. A bilingual email reminds subscribers before conversion.

## [Unreleased] — Typography

The public site, sign-in pages, doctor and admin-staff workspaces, and superadmin portal now use self-hosted Poppins, with lighter headings and controls.

## [Unreleased] — Individual Doctor and Admin staff subscriptions

Admin staff can sign up, confirm their email, manage appointments and turn typed notes into structured drafts. Their plan costs CAD $56 per month or CAD $560 per year. Doctors retain professional verification, consultation recording, transcription and note signing.

## [Unreleased] — Professional pricing

Professional costs CAD $79 per month or CAD $790 per year. Annual billing saves CAD $158 compared with twelve monthly payments.

## [Unreleased] — compliance-fixes

Focused changes on the live V1 line. Paid-only access and the consultation-first
workflow remain. No deployment or production data access is part of this work.

### Why

The [IPC AI Scribes: Key Considerations for the Health Sector](https://www.ipc.on.ca/en/media/6177/download?attachment=)
(sections 3.5, 6.1–6.3) addresses institutional approval, human review,
recorded consent and minimizing source recordings/transcripts. [CPSO's AI
obligations](https://www.cpso.on.ca/physicians-physician-assistants/professional-resources/professional-obligations/clinical-care/Obligations-artificial-intelligence)
require reviewing AI output and obtaining consent before recording.
[PHIPA](https://www.ontario.ca/laws/statute/04p03) governs consent, custodians'
responsibility for agents, safeguards and information minimization (see also
the IPC guidance's PHIPA references). The 48-hour maximum below is GPTDoc's
chosen working-transcript policy, not a statutory deadline or a claim that
Ontario requires every practice to use an EMR-only model.

### Changes and user-visible behaviour

1. **Transcript retention.** Signing in V1 means `approved` (`toDbStatus`). A
   BEFORE trigger clears `patient_notes.transcript` and `transcript_turns` before
   the existing integrity trigger computes the signed content hash. Clinical
   text, signature identity, immutability and version checks remain enforced.
   Existing signed notes are cleaned too. New revisions/audit entries omit raw
   transcripts; old revision copies and expired/signed autosave transcripts are
   removed. The transcript panel explains when text is gone.
   `purge-transcripts` runs through the existing scheduler every five minutes,
   using `connectWithoutActor()`. It updates only working transcript columns,
   never deletes notes, supports `?dryRun=true`, and returns/logs counts only.
   The authenticated cron-secret endpoint is `POST /cron/purge-transcripts`.
   Expired unsigned rows are collected on the next scheduler tick; downtime
   delays that job. Writes also prevent restoring transcripts beyond 48 hours
   or after signing.
2. **Consent for each scribed consultation.** Saved AI notes carry
   `ai_consent_confirmed_at` and `ai_consent_notice_version`. The existing
   `ai_draft` provenance identifies new AI saves for the database guard;
   missing confirmation/version is refused. Manual notes and legacy AI drafts
   remain saveable without fabricated retrospective consent. Recorded
   confirmation cannot later be replaced. As before, recording and saving
   still require a patient reference, and the database still requires every
   note to belong to a patient (`patient_notes_patient_required` is
   unchanged). A visible, editable consent line is
   appended to the note once; regeneration preserves edits to that line.
   Both notice variants explicitly confirm express verbal consent (version
   `2026-11-17`). Patient, appointment, encounter and Clear changes reset
   consent; stale consent saves and recording countdowns cannot approve the
   next encounter. The chart consent card also resets on patient changes.
3. **Human review before export.** Copying an AI draft asks: "I have reviewed
   this AI draft for accuracy". The same gate covers note PDF/email, batch
   print/PDF, bulk data export and summaries derived from unsigned AI notes.
   Each export asks again so an edit cannot inherit an earlier confirmation.
   Signed original notes and manual notes retain their existing export flow.
   Newly generated AI summaries still require review. Code suggestions in the
   scribe, saved note, coding widget and code lookup are labelled for
   verification before billing.
4. **Providers.** Removed DeepSeek key routing and `deepseek-chat` defaults;
   explicit OpenAI-compatible gateway/OpenAI configuration and Anthropic
   fallback retain their precedence and behaviour. Deepgram transcription now
   sends `mip_opt_out=true`, following its [model improvement opt-out
   documentation](https://developers.deepgram.com/trust-security/your-data).
5. **Practice setting at sign-up.** New registrants choose independent health
   information custodian or institutional agent. Agents see the Privacy Officer
   notice and must confirm they have obtained, or will obtain, approval before
   recording. Zod validates the answer and checkbox; both are stored in
   `users.user_metadata`. Existing accounts are not asked at sign-in.
6. **AI partners named on the public site.** The public footer
   (`src/components/public/PublicShell.tsx`, used by the landing, features,
   how-it-works and FAQ pages) now says GPTDoc's AI features are powered by
   its AI partners, OpenAI and Anthropic (English and French).
7. **Public website analytics.** GA4 (`G-PCTRFTYNWW`, override or disable
   with `VITE_GA_MEASUREMENT_ID`) loads only in production builds on
   gptdoc.ai, and only on the seven public pages (`/`, `/landing`,
   `/features`, `/how-it-works`, `/faq`, `/privacy`, `/terms`). Google's
   opt-out flag is checked on every hit, so nothing is sent from the clinical
   app, sign-in, the portal or admin. Google signals and ad personalisation
   are off. Replaces the snippet hand-added to `index.html` on the
   `ga4-live-20261124` deploy, which loaded Google on every page.
8. **Visual overhaul (`design-overhaul`).** New vibrant identity across the
   public site, doctor app and superadmin portal: deep teal actions with mint,
   apricot, sunflower and violet accents, Bricolage Grotesque headlines and
   DM Sans text (self-hosted via `@fontsource-variable`, no font CDN), rounded
   cards and pill buttons, gradient heroes and coloured icon chips, in light
   and dark mode. Motion respects reduced-motion, and the recording, consent,
   editing and attestation surfaces stay calm. Presentation only: no route,
   API, server or compliance-wording changes; the compliance e2e spec passes
   unchanged. Also fixes the two-factor banner overflowing on phones. See
   `docs/design-system.md`.

### Files, configuration and migrations

- **Retention/authorization:** `server/src/cron/purge-transcripts.ts`,
  `server/src/cron/jobs.ts`, `server/src/cron/routes.ts`, `server/src/config.ts`,
  `server/src/authz/policies.ts`, `src/lib/api/database.types.ts`.
- **Consent/review UI:** `src/components/medical/VoiceNoteGenerator.tsx`,
  `ScribeConsent.tsx`, `PatientAiConsent.tsx`, `NoteDetailView.tsx`,
  `V1ConsultationsView.tsx`, `AutoAVSView.tsx`, `BatchPrintView.tsx`,
  `DataExportView.tsx`, `AICodingSuggestionsWidget.tsx`, `CodeLookupView.tsx`
  (all under `src/components/medical/`), `src/pages/Index.tsx`,
  `src/lib/aiDraftReview.ts`, `src/lib/aiConsent.ts`,
  `server/src/ai/consent-copy.ts`.
- **Registration:** `src/pages/Auth.tsx`, `src/hooks/useAuth.tsx`,
  `src/components/auth/PracticeSettingQuestion.tsx`, `server/src/auth/routes.ts`.
- **Providers/config:** `server/src/ai/providers.ts`, `server/src/ai/transcribe.ts`,
  `server/.env.example`. New `TRANSCRIPT_RETENTION_HOURS=48`, integer range
  1–48; removed `DEEPSEEK_API_KEY` from the example. No actual `.env` file
  was read or edited.
- **New migration `server/migrations/0014_scribe_consent_and_transcript_retention.sql`:**
  the two nullable consent columns, consent/retention triggers, narrowly amended
  signed-note integrity, revision/audit
  transcript omission and existing working-copy cleanup.
- **New migration `server/migrations/0015_remove_legacy_audit_transcripts.sql`:**
  removes historical raw transcript fields from audit payloads and nested
  revision snapshots, validates the existing chain and digests first, and
  rehashes affected streams in unchanged sequence order. Records that rewrite
  in the existing `audit_chain_rebaselines` ledger. Clinical note text, event
  identities, actors and times remain. Fails if the chain is already damaged;
  it does not silently repair prior damage. Both SQL files are idempotent;
  no existing migration was edited.
- **Tests:** new `server/src/cron/transcript-retention.test.ts`,
  `server/src/ai/providers.test.ts`, `server/src/auth/practice-setting.test.ts`,
  `src/pages/Auth.compliance.test.tsx`,
  `src/components/medical/PatientAiConsent.test.tsx`,
  `src/components/medical/DataExportView.test.tsx`, `src/lib/aiDraftReview.test.ts`;
  extended `VoiceNoteGenerator.test.tsx`, `NoteDetailView.test.tsx`,
  `src/hooks/useAuth.test.tsx`, `src/lib/aiConsent.test.ts` and
  `server/src/ai/boundary.test.ts`. Touched frontend suites now assert live V1
  labels instead of retired chart-picker/approval labels.

Apply both migrations and deploy the matching server/frontend together.
Migration 0015 locks the audit table while redacting and rehashing; schedule a
maintenance window sized for the audit history. Keep the scheduler enabled or
call the protected cron endpoint externally at least every five minutes.
Existing backup/WAL copies are not rewritten by these migrations; restore must
apply the policy before serving restored data.

### Verification on local scratch Postgres

- Frontend and server `npm run typecheck`: pass.
- Targeted frontend Vitest selection: **84 passed, 0 failed** across ten files
  (scribe, saved note/export, consent, registration and supporting checks).
  Final scribe-only rerun after the last UI edits: **36 passed, 0 failed**.
- Targeted server `node --import tsx --test --test-concurrency=1`: **48 passed,
  0 failed, 0 skipped** across nine files, with `NODE_ENV=test` and
  `ENFORCE_DATABASE_RLS=true`. Includes signing/purge, legacy cleanup and
  idempotent migration replay, audit hashes, consent history, registration
  schema, providers, scheduler and authorization registry.
- Migrations applied from empty scratch databases at `127.0.0.1:55470` only;
  synthetic fixtures only. The final run used the complete migration set.
  Both scratch databases were dropped after verification.
- Windows verification used `npm.cmd`/`npx.cmd`. A temporary Vite config with
  `envDir: false` prevented dotenv reads; a temporary Node preload supplied a
  scratch cache username when this sandbox's `os.userInfo()` failed inside
  tsx. Neither helper changes application code or is shipped.

### Deliberately not done — owner decisions

- Restore the AI data-boundary acknowledgement stop. `dataBoundaryRefusal()`
  remains unchanged; this work does not reinstate that deployment gate.
- Set a retention limit for **unsigned draft note bodies**. Only raw working
  transcripts expire; clinical draft text remains.
- Decide whether GPTDoc should retain **signed notes at all**, or adopt a full
  EMR-only model with confirmed handoff and removal from GPTDoc. Signed notes,
  addenda, clinical revision text and handoff behaviour remain.


## 2026-11-16 — `gptdoc-v1-launch` restored to the September build plus fixes

On 2026-11-16 production was redeployed from the tip of `gptdoc-v1-launch`
(`596c0d40`, 2026-11-01). That tip was 415 commits past the September build:
two "merge main into gptdoc-v1-launch, keeping both sides" merges made by a
Cursor agent on 2026-10-24 (`dfdd1d29`, `00f9b238`, about 1,250 files and
+154k lines from `main`, including about 81 migration files), two more Cursor
commits (`b166c50a`, `6354534b`), and the 2026-11-01 work (#289–#295). The
interface and much of the behaviour changed as a result.

`gptdoc-v1-launch` now has the same files as `live-security-fixes`: the
September build `b5ade0de` plus the fixes listed below. This is done with a
restore commit, not a history rewrite. The previous tip is kept on the branch
`gptdoc-v1-launch-backup-2026-11-16`.

What the restore takes out, and where it went:

| Removed | Status |
| --- | --- |
| Merges of `main` (`dfdd1d29`, `00f9b238`) and the Cursor commits `b166c50a`, `6354534b` | Reviewed with `main`; see "Dismissed from `main`" and "Reviewed and deferred" below. |
| #289 privacy disclosures (`915bad72`) | Kept: ported into `src/pages/Privacy.tsx` (see "Changed"). |
| #292 alert queries, refresh and realtime recovery (`5d4dfc41`) | Kept: ported (see "Fixed"). |
| #290 Ontario-first marketing copy (`910e6943`) | Removed. Owner decision whether to bring it back. |
| #293 note initialization and treatment feedback (`45dd670f`) | Removed. It targets the merged `NoteDetailView` from `main`, not the September one; port only if the bug shows on the September build. |
| #294 view feedback, navigation and drug-lookup latency (`596c0d40`) | Removed. Built on the merged code. |
| #295 launch feature planning document (`65334bb5`) | Removed. Document only; still available on the backup branch. |

**Database.** If the 2026-11-16 deploy also ran the newer migrations against
the production database, the database is now ahead of this code. They are
additive, so the September code should still run, but check
`schema_migrations` before deploying and do not try to undo migrations by
hand.

## [Unreleased] — `live-security-fixes`

Base: `b5ade0de` (the build reported by `https://api.gptdoc.ai/version`,
2026-09-29). Reviewed against `origin/main` at `a32c5c45` (2026-11-13): 263
first-parent merges, 640 commits.

### Before deploying (operator)

- **Rotate the superadmin and seeded doctor passwords.** The old seed scripts
  held them as literals; they remain in git history even though this change
  removes them.
- Set the new server variables where used: `ADMIN_EMAIL`, `ADMIN_PASSWORD`,
  `DEMO_EMAIL`, `DEMO_PASSWORD` (seed scripts only), optional
  `REFRESH_REQUESTS_PER_MINUTE` (default 120), `MAIL_TIMEOUT_MS` (default
  10000) and `ACCOUNT_DELETE_ATTEMPTS_PER_HOUR` (default 3). See
  `server/.env.example`.
- Confirm `ENFORCE_DATABASE_RLS=true` and that `LAB_INTERFACE_KEY` is unset.
- The API should connect as a dedicated role that does **not** own the tables
  and is not shared with other applications. The table owner keeps TRUNCATE and
  bypasses row-level security on paths that do not switch role.
- Back up the database, then in **one maintenance step** run `npm run migrate`
  in `server/` (applies `0008`–`0013`) and immediately restart the API on the
  new build, then redeploy the frontend `dist/`. Do not apply the migrations
  early or run the new build without them: migration `0012` and the new 2FA
  code depend on each other, and either one alone breaks two-factor sign-in
  and settings.
- After deploying: `/version` shows the new commit; the notification bell loads;
  an unauthenticated `/realtime` upgrade returns 401 (not 404).

### Security

| Change | Source | Files |
| --- | --- | --- |
| Changing your password requires the current password, and an authenticator or backup code when 2FA is on. Wrong answers are refused (403) and locked after 5 in 15 minutes. | `main` `88945227` (#156) | `server/src/auth/registration.ts`, `routes.ts`, `src/components/medical/SecuritySettingsView.tsx`, `src/lib/api/client.ts` |
| Two-factor sign-in is enforced. A password alone now returns a 5-minute pending token; `POST /auth/login/verify-2fa` exchanges it plus a code for a session. Remember-me still works. | `main` `c59789b8` (#103) | `server/src/auth/service.ts`, `tokens.ts`, `routes.ts`, `src/pages/Auth.tsx`, `src/hooks/useAuth.tsx`, `src/pages/PatientPortal.tsx` |
| 2FA columns can only be changed by the server's 2FA code path (database trigger), and an authenticator code can be used only once. Setting up 2FA again while it is on is refused. | `main` `fdc263ec` (#180), `88945227` | `server/migrations/0012_two_factor_columns_guarded.sql`, `server/src/auth/totp-replay.ts`, `two-factor.ts` |
| Wrong codes are limited per account (5 in 15 minutes) on the 2FA sign-in step, password change and the signed-in 2FA actions (verify, turn off, regenerate backup codes). Attempts are serialised on the account row, so the limit cannot be outrun with parallel requests. Before this, a stolen session could guess codes without limit to turn 2FA off. | review of this change set | `server/src/auth/service.ts`, `registration.ts`, `two-factor.ts` |
| New TOTP secrets are 160 bits (proper base32 of 20 bytes). Existing enrolments keep working. | `main` `f190ef66` | `server/src/auth/totp.ts` |
| Account deletion requires the password and/or a 2FA code, is limited to 3 attempts per hour, answers a wrong password or code with 403 (so the browser does not silently retry and spend the allowance), and is all-or-nothing (a failure deletes nothing instead of reporting success with data left behind). | `main` `a8b05c48` (#118), part of `88ceb8d5` | `server/src/account/delete.ts`, `SecuritySettingsView.tsx` |
| Print and PDF output escapes patient, transcript and AI text instead of writing it as HTML into a same-origin window (XSS). | `main` `0a3b714f` (#102), `ec73f963` (#106) | `src/lib/htmlEscape.ts`, `src/utils/printUtils.ts`, `pdfGenerator.ts`, `cms1500Generator.ts`, `statementGenerator.ts`, `AutoAVSView`, `BatchPrintView`, `PatientEducationView`, `SuperbillView`, `NoteDetailView` |
| A user can no longer enrol themselves as owner of a practice they did not create (database policy and application policy). | `main` `f39ea2b7` | `server/migrations/0011_practice_members_owner_check.sql`, `server/src/authz/policies.ts` |
| The encounter-audio purge only deletes storage keys inside the recording physician's own folder. | `main` `f39ea2b7` | `server/src/storage/keys.ts`, `server/src/cron/purge-encounter-audio.ts` |
| `cosign_note` records the signed-in caller; nobody can co-sign in another physician's name or co-sign their own note. | `main` migration 0029 (#170) | `server/migrations/0010_cosign_records_the_caller.sql`, `policies.ts` |
| API roles can no longer `TRUNCATE` tables (row-level security does not cover it), and `check:schema` fails if they regain it. | `main` migration 0013 (#143) | `server/migrations/0009_revoke_truncate_from_api_roles.sql`, `server/scripts/check-schema.ts` |
| Seed scripts read account emails and passwords from the environment and refuse to run without them; the purge script requires `CONFIRM_PURGE_DATABASE` to name the database. | `main` `089bc96f` (#315), seed scripts only | `server/scripts/*seed*.ts`, `server/src/auth/seed-passwords.ts` |
| Outbound mail times out after 10 s (a stalled provider could hold database connections and block sign-in); AI gateway failures are logged by status and size, never by response body. | `main` `a0c0ee43` (#115) | `server/src/email/mailer.ts`, `server/src/ai/upstreamFailure.ts`, `routes.ts`, `transcribe.ts` |
| Backups refuse to write into a directory git would track; `backups/` and `*.dump` are ignored. | `main` `5edbeeb4` (#92) | `.gitignore`, `server/scripts/backup.sh` |
| Dependency security patches within existing ranges: `qs`, `ip-address`, `proxy-addr`, `body-parser` (server); `dompurify`, `source-map-js`, `postcss-selector-parser` (frontend). `package.json` ranges unchanged. `zod` remains (fix needs a major upgrade). | `npm audit fix` | lockfiles |

### Fixed

| Change | Source | Files |
| --- | --- | --- |
| Notification bell no longer fails on every screen: it read `clinical_alerts.message`, which does not exist (`description`). Failures now show an error with Retry instead of "all caught up". | `gptdoc-v1-launch` `5d4dfc41` (#292) | `NotificationCenter.tsx`, `AppHeader.tsx` |
| `/realtime` answered 404 when the database listener failed at start-up; the upgrade handler is now always attached and the listener retries. The browser retries a failed socket instead of caching the failure until reload. | `main` `15b4bcb5`, `5d4dfc41`, `09b0ebe1` | `server/src/realtime/routes.ts`, `listener.ts`, `src/lib/api/client.ts`, `NotePresenceIndicator.tsx` |
| Sessions are no longer ended by a temporary server, database or rate-limit error; only a real 401/403 signs out. | `5d4dfc41` | `src/lib/api/client.ts`, `server/src/auth/routes.ts` |
| Session refresh limit is per minute and configurable (was 60 per 15 minutes per IP, which could sign out a clinic sharing one address). | `main` `578e8a3f` (#93) | `server/src/auth/routes.ts`, `server/src/config.ts` |
| Account deletion and scheduled jobs failed on reused database connections (`auth.uid()` raised on an empty claims setting). | `main` `68599f8a` (#233), `186b53c9` (#230), `34b29be4` (#232) | `server/migrations/0008_auth_claims_tolerate_empty.sql`, `server/src/db.ts`, `server/src/cron/routes.ts`, `server/src/account/delete.ts` |
| The service worker cached build chunks, causing random load failures after deploys; it now caches only the app shell (cache `gptdoc-v4`). | `main` `69be8805` (#281), `sw.js` only | `public/sw.js` |
| A screen whose code fails to load reloads once (at most once a minute) instead of looping or showing a dead screen. | `main` `6ea2b7ab` (#280) | `src/lib/clientFaultShield.ts`, `src/components/ErrorBoundary.tsx` |
| Clinical alerts were inserted again on every visit; the hook now checks the table first. Existing duplicates are dismissed (not deleted), keeping the oldest. | `main` `498a0359` (#149), migration 0018 (#150) | `src/hooks/useClinicalAlerts.tsx`, `server/migrations/0013_dismiss_duplicate_clinical_alerts.sql` |
| Speaker labelling on a saved note returned 403 because the consent flag was not sent. | `main` `9953df0e` (#109) | `NoteDetailView.tsx` (also the unused `CriticalFactsTray.tsx`, so the call-site guard test passes) |

### Changed (public copy)

- Privacy policy (`src/pages/Privacy.tsx`, from `gptdoc-v1-launch` `915bad72`,
  #289): removes the "[privacy contact not yet configured]" placeholder and
  developer notes, replaces "NPI number" with the provincial licence number,
  and replaces the claims that no external AI gateway is used by default and
  that processing stays in Canada with an accurate statement that transcription
  and drafting use external providers that may process outside Canada. The
  "we never train AI models" sentence is removed, as in #289. **Needs legal
  review before deploy.** Contact falls back to `privacy@gptdoc.ai` unless
  `VITE_PRIVACY_CONTACT` is set.

### Behaviour users will notice

- Users with 2FA get a code screen after their password at sign-in.
- Changing a password asks for the current password (and a code with 2FA).
- Deleting an account asks for the password and/or a code. OAuth-only accounts
  without 2FA cannot self-delete until they add a password or 2FA.
- Each authenticator code works once.
- The first page load after deploy re-downloads the app (new service-worker
  cache).
- Some duplicate clinical alerts disappear (dismissed, recoverable; the
  migration header has the SQL to undo it).

### Known limits of this change set

- `/admin/me/password` checks the current password but not a 2FA code.
- The 2FA pending token (5 minutes) is not single-use and is not invalidated by
  a password reset made in those 5 minutes; it still needs a valid, unused code.
- Accounts whose data is protected by database triggers (signed visits,
  vitals, recordings and similar) now get a clear error on self-deletion and
  nothing is deleted; the full deletion order from `main` `88ceb8d5` is not
  ported yet.
- The 2FA column guard only holds with `ENFORCE_DATABASE_RLS=true`.

### Dismissed from `main` — and why

Everything below was reviewed against the live code and **not** ported. Each
group can be revisited deliberately later; none of it should arrive through a
bulk merge.

| What | Source on `main` | Why it was dismissed |
| --- | --- | --- |
| Free trial / "free notes for new accounts", rebuilt checkout and webhook, plan check on every model call | #316 `3e20b70c` (+ migration 0082) | Contradicts the V1 access model (paid only, no free plan or trial). Live already has checkout, portal, webhook and usage reservations. It also moves `stripe` from ^18 to ^23 on the live billing path. |
| New administrator console | #319 `02ae00b0` | Live already has the platform admin API and screens (users, verifications, subscriptions, audit, suspend). A second console is churn, not a fix. |
| Demo-first landing page and product-clarity copy | #323 `a32c5c45`, #320 `87926a8a`, #184, #290 | Conflicts with the paid-only V1 public site and pricing. Marketing copy is an owner decision, not a port. |
| Letters, referrals, work/school notes, visit packets, form drafting and form packs | #86, #181–#183, #187–#206, #226, #247–#251, #255, #146 | New modules beyond the V1 consultation loop; dozens of migrations; live has no backend for them. |
| Clinical workbench, decision memory, review inbox, follow-up tasks and queues, finish-my-day, visit changes, review-with-sources | #85, #88, #90, #112, #157, #208, #234–#246, #264 | Feature expansion beyond V1, largely AI-generated and unsupervised; not reachable from the live UI. |
| Today's-list front-desk actions (check-in, room, no-show, cancel, reschedule, book next) | #254, #256–#275 | They edit `DashboardView`; live ships `V1TodayView`. No effect on live without a redesign. |
| Research workspace, evidence library, learning journal | #286–#288 | Out of V1 scope; adds clinical-adjacent AI surface with no clinical review. |
| Telehealth capture, desktop app, phone capture | #277, #282–#284 | New products; video-visit privacy prerequisites (private bridge, DPA) are not met. |
| EMR helper browser extension | #317 `e0c7b8e5` | New product. EMR integration is out of V1 except "integration ready" messaging. |
| OHIP claims, fax, OLIS/HRM, OSCAR appointment import | #80, #209/#210, #306–#308 | Ontario integrations explicitly outside the pilot scope; OSCAR is removed from V1; the MC EDT layout is not conformance-tested. |
| Multilingual interface and clinical handouts | #127–#131, #144, #154/#155 | Large translation surface; French completion still open on `main` itself. |
| Public doctor directory and symptom checker | #126, #162, #174 | Scope creep; the symptom checker is a clinical-risk surface that `main` itself keeps disabled. |
| Scribe workspaces, recording flush queue, durable upload reservations, long audio | #111, #159, #160, #172, #207, #303 | Rewrites of the recorder that live does not share (about 1.5k lines of drift); live's simpler "discard audio after transcription" policy is intentional. |
| "Write from this visit" with earlier visits as AI background | #318 `1bcfee65` | New AI feature that can carry stale findings forward into a new note. |
| Lovable bot commits (health card, smart phrases, fee schedule, privacy-breach log, e-consult, billing screens, plan files) | `7646e33e`…`3e4199b4`, `df663246`…`0ca0a95c` | Unreviewed bot output, five migrations (0078–0082), features outside V1. |
| Clinic readiness checks, support diagnostics, pilot evidence and qualification tooling | #227, #241, #299, #304 | Process tooling for a pilot, not a change to the running product. |
| Docker/Caddy packaging, container images | #297 | Live is deployed with PM2; no Docker. |
| Major dependency upgrades: React 19, Tailwind 4, TypeScript 7, zod 4, date-fns 4, @hookform/resolvers 5, @types/node 26, tailwind-merge 3, @eslint/js 10, globals 17, react-resizable-panels 4 | dependabot #61–#64, #95, #96, #134, #135, #137, #142, #166–#169 | `main`'s own history (`51b176a3`, #176, `f358190b`) shows these broke import, build or typecheck. Not worth the risk on a live app. Security patches are applied in-range instead (see above). |
| Minor/patch dependency groups | dependabot #108, #122, #132, #133, #148, #161, #164, #165, #177, #178, #212, #213, #217, #218, #237, #238, #272, #273, #300, #301, #309, #310 | No cited advisories. Apply targeted, audited patch updates on the live line when needed. |
| Server returns `[]` when the `clinical_alerts` query fails on schema drift | `8b968ba6` (gptdoc-audit-followup) | Hides clinical alerts behind an empty bell. The real cause (a wrong column name) is fixed directly. |
| Fixes for code that live does not have: OAuth/magic-link CSRF and pre-hijack, 2FA on OAuth, lab-key per-clinic keys, sign-dialog name, follow-up review date, setup gates, React 19 revert, zod 4 compatibility | #98, #100, #104, #105, #110, #114, #117, #124, #253, #279 | The affected code is not in the live build. (Lab keys: confirm `LAB_INTERFACE_KEY` is unset in production instead.) |
| CI, test-fixture, lint and documentation churn | #83, #89, #138, #209, #228, #229, #231, #298, #305, #314, #321, `1725b930`/`1fb0203d`, `99d31354`, `105ca339` | No effect on the running product. |

### Reviewed and deferred (owner decision)

These are worth doing but need a decision or a careful test pass, so they are
not in this change set.

| What | Source | Note |
| --- | --- | --- |
| DATE columns read as midnight UTC (date of birth can show a day early) | `88ceb8d5` (#171) | One-line server type parser, but every client date read must change with it. Test on a copy of the database first. |
| Medication reconciliation saves the prescription name and drops the patient-reported dose | #322 `3c8ec769` | Port a minimal fix to the matching and save; the full change adds a new endpoint. |
| Consent from the previous patient can confirm the next chart | #302 `6350a69e` | Minimal fix: remount `ScribeConsent` per patient. |
| Error reports may carry patient text | #311 `b8864fd2` | Send fixed categories only. |
| Admin password change: rate limit, 2FA, admin recipients from env | #276 `fd912419` | Hand-port into `server/src/platform/routes.ts` and `server/src/email/mailer.ts`. |
| Presigned upload: MIME allow-list and signed size | `849a3611` | Check the recorder's MIME types first. |
| Per-clinician rate limiting, self-hosted font, search `%`/`_` escaping | #152, #186, `6354534b` | Small, low risk, low urgency. |
| Consultation without a patient chart, single Professional plan | `b166c50a` | A V1 product change, not a fix. |
