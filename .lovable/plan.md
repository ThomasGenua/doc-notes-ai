# Full-app audit plan

Goal: verify the EHR actually works end-to-end before adding more features. Catch broken flows, console/network errors, RLS gaps, and dead buttons.

## 1. Automated checks (fast, no UI)
- Run Supabase **linter** — surface RLS gaps, missing indexes, `security definer` issues
- Run **security scan** — RLS coverage, exposed columns
- Pull recent **edge function logs** for the 3 new AI functions (`triage-message`, `pre-chart-brief`, `draft-message-reply`) + existing (`voice-to-note`, `ai-coding-suggestions`, `verify-eligibility`) — look for 4xx/5xx
- Pull recent **postgres logs** — look for policy denials, constraint violations
- TypeScript typecheck (build runs automatically)

## 2. Edge function smoke tests via curl
Call each AI function with a representative payload as the logged-in preview user and assert 200 + sane body:
- `triage-message` (empty body, processes inbox)
- `pre-chart-brief` (with a real appointment_id)
- `draft-message-reply` (sample subject/content)
- `voice-to-note`, `ai-coding-suggestions` (sample transcript)
- `verify-eligibility` (sample patient/payer)

## 3. Critical UI flows in the browser
Navigate the preview and verify these actually complete (not just render):
1. **Sign in** → land on `/app`
2. **Create patient** → appears in list
3. **Create appointment** → "Brief" button → AI summary renders
4. **Open SOAP note → voice dictate (ambient mode) → stop** → note + ICD/CPT auto-populate
5. **Portal messages**: Triage inbox → category/urgency badges appear → Draft with AI → Send reply → new message row inserted
6. **Create claim → submit → ERA import** path renders without crash
7. **Lab order → result entry → flowsheet** renders
8. **Patient portal** (separate route) → patient sees messages/appointments

## 4. Dead-button + empty-state sweep
For each view in `src/components/medical/`, click primary CTAs and confirm:
- No console errors
- No silent failures (toast on error)
- Empty states render (already done) — verify they don't flash

## 5. Mobile responsiveness spot check
Set viewport to 390x844 and verify the table-heavy views still render (FeeSchedule, PatientStatements, PaymentPosting, ERAImport, BatchEligibility).

## 6. Deliverable
A single audit report with:
- ✅ what works
- ⚠️ what's flaky or has warnings
- ❌ what's broken (with one-line fix proposal each)

Then, with your approval, fix the ❌ items in a follow-up pass.

## Technical notes
- Browser automation uses your logged-in preview session, so all RLS-protected tables are exercised as the real user.
- I will NOT perform destructive actions (delete patient, delete claim) without asking.
- Estimated time: ~one tool-heavy round; no schema changes expected unless the audit uncovers a missing column.

Reply **go** to start, or tell me which sections to skip (e.g. "skip 5", "only 1+2+3").
