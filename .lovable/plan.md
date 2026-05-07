
# What's left to build

Phase 1 skeletons + empty states are done across ~40 dashboard views. Here's what I'd tackle next, ordered by impact.

## Option A — Finish Phase 1 polish (1 pass)

Closes out the foundation so the app feels production-grade.

1. **Mobile card layouts** for data-dense tables that still render as horizontal-scroll grids on phones:
   - Problems list, Prescriptions, Claims tracking, Lab results, Tasks, Appointments
   - Pattern: detect `useIsMobile()` → render stacked `<Card>` per row instead of `<Table>`
2. **Wire `safeQuery` into top 10 Supabase call sites** so failures show consistent toasts (Patients, Notes, Prescriptions, Labs, Appointments, Tasks, Claims, Documents, Messages, Vitals).
3. **Command palette (⌘K)** — `GlobalSearch` + `useKeyboardShortcuts` already exist; mount globally in `Index.tsx`, wire jump-to-view + jump-to-patient.
4. **Session timeout banner** — `useSessionTimeout` exists; surface a "stay signed in" countdown 2 min before expiry.

## Option B — Jump to Phase 2 (AI-native workflows, biggest demo win)

1. **Ambient scribe** — live mic in encounter view → streaming transcript → auto-SOAP + ICD/CPT on stop. Reuses `voice-to-note` + `ai-coding-suggestions` edge functions.
2. **AI inbox triage** — new edge function classifies portal messages (clinical / admin / refill / billing), suggests reply, routes to a task. Adds `category`, `suggested_reply`, `urgency` columns to `portal_messages`.
3. **AI pre-charting brief** — on opening a scheduled appointment, generate a one-paragraph "what to know" from prior notes, labs, meds, problems.
4. **Auto-draft patient replies** — button in portal messages that drafts in your voice; you edit + send.

## Option C — Phase 3 revenue cycle depth

1. Real-time eligibility at scheduling (call `verify-eligibility` on booking; show coverage + copay inline).
2. Claim scrubber rules engine (configurable rules table, run pre-submission, block + suggest fix).
3. Denial worklist + AI appeal letters (ERA denials → tasks → one-click PDF appeal).
4. Patient payment plans + autopay stub.

## Recommendation

**A then B.** Option A is ~1 pass and removes the last rough edges. Option B is the demo-winning work — ambient scribe alone makes the app feel categorically different from any other EHR.

Reply with **A**, **B**, **C**, or **A then B** and I'll start.
