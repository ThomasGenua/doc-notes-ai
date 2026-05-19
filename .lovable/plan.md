# Audit + build-out plan

You said "all" + "audit first". Here's the order.

## Phase 1 — Audit (read-only, no schema changes unless ❌ items force it)

**Already pulled:**
- Linter: 11 WARN findings (2× `USING (true)` on non-SELECT policies, 9× SECURITY DEFINER functions exposed to anon/auth). No ERRORs, no RLS-disabled tables.
- Edge function logs: zero invocations on all 8 AI functions — they've never been called in prod. Need live smoke tests.

**Still to run:**
1. Security scan (`security--run_security_scan`) — get the full RLS/column-exposure picture
2. Curl smoke test each edge function with a real payload as the logged-in preview user — assert 200 + sane body
3. Browser sweep of critical flows (sign-in → patient → appointment → SOAP → portal message → claim → ERA → lab)
4. Mobile (390×844) spot-check on table-heavy billing views

**Fix in audit phase (only if found):**
- Tighten the 2 `USING (true)` non-SELECT policies
- Lock down anon EXECUTE on the 4 SECURITY DEFINER fns that don't need to be public (`has_role`, `is_practice_admin`, `is_practice_member`, `update_updated_at_column`, `handle_new_user` — most should be auth-only or revoked)
- Any ❌ from smoke tests / browser sweep

**Deliverable:** one report with ✅ / ⚠️ / ❌ and one-line fixes.

## Phase 2 — Build all four tracks

### 2a. Ambient scribe polish
- Stream partial transcripts to UI during dictation (chunked Whisper, not just end-of-recording)
- Show live SOAP-structured preview (S/O/A/P sections fill as you talk)
- Speaker tag hints (Provider vs Patient) via simple turn detection
- One-click "Attach to encounter" → writes SOAP + auto-runs `ai-coding-suggestions` to populate ICD/CPT on the encounter

### 2b. Smart Inbox automation
- DB trigger on `portal_messages` INSERT → calls `triage-message` edge function
- New columns: `triage_category`, `triage_urgency`, `triage_confidence`, `triaged_at`
- Inbox UI: urgency badges, category filter, "Bulk AI draft replies" action (calls `draft-message-reply` for all selected)
- SLA timer: red badge if urgent message > 2h unanswered

### 2c. Pre-chart brief everywhere
- Cache briefs in new `appointment_briefs` table (appointment_id, brief_json, generated_at, model)
- Dashboard agenda rows: inline "Brief" expandable section using cached brief or generate on demand
- Patient chart header: brief chip when an appointment is today/tomorrow
- Auto-generate brief 30 min before scheduled appointment (cron-style, optional)

### 2d. Population health + care gaps
- New view `PopulationHealthView.tsx` under `/app`
- Cohort builder: filter by problem (e.g. `medical_history contains 'Diabetes'`), age, last visit
- Care gap rules (config in code, not DB):
  - Diabetic + no A1c in 6 months
  - HTN + no BP recorded in 3 months
  - Adults + no preventive visit in 12 months
- Outreach worklist: select patients → "Send recall" creates `appointment_recalls` rows + portal messages
- MIPS measure summary: % compliant per measure

## Technical notes
- All new views: lazy-loaded with React.lazy + Suspense (per architecture rule).
- All AI calls via existing Lovable AI Gateway pattern (`google/gemini-2.5-flash` for fast triage, `gemini-2.5-pro` for clinical reasoning).
- New tables get RLS scoped by `physician_id` matching existing pattern; `appointment_briefs` and triage columns follow same model.
- No new secrets needed — `LOVABLE_API_KEY` covers all AI calls.
- Estimated scope: audit ≈ 1 round, then ~1 round per build track (4 rounds). I'll pause between tracks for your review.

## What I will NOT do
- Destructive deletes during audit (no delete-patient/delete-claim browser actions)
- Schema changes outside what the audit or each build track explicitly requires
- Anything in `src/integrations/supabase/`, `.env`, or reserved Supabase schemas

Reply **go** to start Phase 1, or tell me to reorder/drop tracks.
