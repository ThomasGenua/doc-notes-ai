# What to build next

Phase 1 (skeletons, empty states, mobile cards on the worst tables, ⌘K, session timeout) is essentially done. Here's where to go from here, ranked by impact.

## Recommended: B (AI-native workflows)

This is the demo-winning work. None of it exists in the app today and each item makes the product feel categorically different from a normal EHR.

1. **Ambient scribe in the encounter view**
   - Live mic toggle → streaming transcript panel → on stop, auto-generate SOAP + ICD/CPT suggestions.
   - Reuses existing `voice-to-note` and `ai-coding-suggestions` edge functions; adds a streaming UI shell.
2. **AI inbox triage for portal messages**
   - New edge function classifies each inbound message (clinical / refill / billing / admin), assigns urgency, drafts a suggested reply.
   - Adds `category`, `urgency`, `suggested_reply` columns to `portal_messages`; surfaces a "Triage inbox" button + per-row badges.
3. **AI pre-charting brief**
   - On opening a scheduled appointment, generate a one-paragraph "what to know" pulled from prior notes, labs, meds, problems, and recent messages.
   - New `pre-chart-brief` edge function; cached per appointment.
4. **Auto-draft patient replies**
   - Button in portal message thread that drafts a reply in the clinician's voice; clinician edits + sends.

## Alternative: C (revenue cycle depth)

Higher value for a billing-focused buyer, less flashy in a demo.

1. **Real-time eligibility at scheduling** — call `verify-eligibility` on booking, show coverage + copay inline.
2. **Claim scrubber rules engine** — configurable rules table, runs pre-submission, blocks + suggests fix.
3. **Denial worklist + AI appeal letters** — ERA denials become tasks, one-click PDF appeal.
4. **Patient payment plans + autopay stub.**

## Alternative: A (final polish)

Smallest, finishes the foundation.

1. Mobile card layouts on the remaining table-heavy views (FeeSchedule, PatientStatements, PaymentPosting, ERAImport, BatchEligibility).
2. Wire `safeQuery` into the top 10 Supabase call sites for consistent error toasts.

## Technical notes

- All new AI features go through `ai.gateway.lovable.dev` with `google/gemini-2.5-flash` (already the project default).
- Ambient scribe uses MediaRecorder + chunked streaming to a new `voice-stream` function (or extends `voice-to-note` with a streaming mode).
- Portal triage requires a migration adding 3 columns to `portal_messages` and a backfill job for existing rows.
- Pre-charting brief needs read access to notes/labs/meds/problems for the appointment's patient — already covered by current RLS for the assigned clinician.

## Pick one

Reply **B**, **C**, **A**, or a custom combo (e.g. "B1 + B2 only") and I'll start.
