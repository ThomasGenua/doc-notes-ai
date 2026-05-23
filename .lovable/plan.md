## What's left to polish / build

Most major tracks are done. Here are the remaining high-value gaps grouped by effort.

### A. Wire-up gaps (small, high ROI)
1. **Auto-triage trigger server-side** — current triage runs in browser on inbox load. Move to a DB trigger on `portal_messages` INSERT calling `triage-message` so messages are triaged even when no one has the inbox open.
2. **Pre-chart brief cron** — auto-generate briefs 30 min before appointment (scheduled edge function) instead of on-demand only.
3. **Ambient scribe → encounter** — after SOAP generated, one-click "Attach to encounter + auto-code" that chains `ai-coding-suggestions` and writes ICD/CPT to the encounter row.
4. **Care-gap → recall closure loop** — when a recall appointment is completed, auto-resolve the matching `care_gaps` row.

### B. Observability & trust
5. **Edge function smoke tests** — curl each of the 9 AI functions with real payloads as the preview user, log pass/fail. Right now logs show zero invocations.
6. **AI usage dashboard** — small admin view: tokens/calls per function per day, error rate, p95 latency. Reads from edge function logs.
7. **Audit trail for AI outputs** — every AI-generated artifact (SOAP, triage, brief, denial analysis) gets an `ai_outputs` row with model, prompt hash, output, accepted/rejected so we can prove provenance.

### C. Net-new features (larger)
8. **Order Sets v2** — link order sets to CDS rules so an "Acute pharyngitis" order set auto-fires when that ICD is added to the problem list.
9. **Patient-facing AI summary** — after-visit summary in plain language (6th-grade reading level) auto-attached to the portal.
10. **Referral loop closure** — track outbound referrals → expected consult note → auto-flag if no note received in N days.
11. **Quality measure auto-calc** — nightly job recomputes MIPS measure compliance from clinical data instead of manual entry.

### D. UX polish
12. **Global command palette** (⌘K) — jump to patient, run action, open view.
13. **Mobile inbox + tasks** — current dense tables are tight on 390px; convert to card layout under sm breakpoint.
14. **Empty-state CTAs** everywhere — many views still show blank cards with no "create first X" button.

### Recommended next batch
If you want one round, do **A1 + A2 + A3** (auto-triage trigger, brief cron, attach-to-encounter). That closes the automation loop the Phase 2 work started and makes the AI features run without manual clicks.

If you want a bigger round, add **B5 + B7** so we have proof the functions work and an audit trail.

Reply with a letter group (A / B / C / D) or specific numbers (e.g. "A1, A3, B7") and I'll build.