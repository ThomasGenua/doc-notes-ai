# What to build next

The product is broad. The biggest gains now come from **depth, polish, and trust** rather than new modules. Pick one track — I recommend Track A first.

---

## Track A — Compliance & Audit polish (finish what we started)
The review queue is live but thin. Make it production-credible.

1. **Reviewer notes dialog** on each audit row (currently quick-action only) with multi-line note + status history.
2. **Review history timeline** per audit event — who reviewed, when, status changes.
3. **Bulk actions** in the queue: select multiple → mark reviewed / flagged.
4. **Saved filters & scheduled compliance digest** (weekly summary email of pending reviews via edge function).
5. **CSV export** of the review queue for external auditors.
6. **Realtime updates** on `audit_log_reviews` so multiple compliance staff stay in sync.

---

## Track B — Trust & Reliability
Things reviewers/buyers look for.

1. **Global error boundary + friendly fallback** (currently runtime errors blank-screen sub-views).
2. **Empty-state illustrations** across data-light views (tasks, referrals, recall).
3. **Loading skeletons** instead of spinners in dense tables (Audit Log, Claims, Patients).
4. **Toast → inline confirmation** for destructive actions (delete patient, void claim).
5. **Session timeout warning modal** (the hook exists; surface a 60s warning).
6. **"Last synced" indicators** on realtime views.

---

## Track C — Clinical depth
Make the EHR feel less like a demo.

1. **Encounter timeline view** per patient — SOAP notes, orders, results, meds, messages on one chronological rail.
2. **Problem list with ICD-10 linkage** driving CDS alerts and assessment auto-fill.
3. **Order Sets → one-click apply** to active encounter (today they exist as templates only).
4. **Lab result trending charts** (sparklines on the patient header for key analytes: A1c, BP, eGFR).
5. **Care gap dashboard** (patients overdue for A1c, mammogram, colonoscopy by age/condition).

---

## Track D — Workflow speed
Direct time-savings for clinicians.

1. **Command palette (⌘K)** — jump to patient, action, or view; wire to existing keyboard-shortcut hook.
2. **Inline patient search** in the top bar (currently requires opening Patients view).
3. **"Resume where you left off"** — restore last open patient + tab on login.
4. **Quick-note dictation widget** pinned to the sidebar, available from any view.
5. **Batch refill approval** screen for pending eRx refills.

---

## Track E — Demo & marketing polish
The first-impression layer.

1. **Demo onboarding tour** (3–5 step coachmarks on first visit) — highlights AI Agent, voice notes, CDS.
2. **Seed richer demo data** (more patients, varied conditions, realistic claims pipeline) so every view looks alive.
3. **"Switch role" in demo** — toggle between Physician / Nurse / Billing / Admin to showcase RBAC.
4. **Landing page case-study cards** + screenshot carousel pulling from real screens.

---

## Recommendation
Start with **Track A (1–3) + Track B (1, 2, 3)** in one pass — it makes the whole app feel finished and is ~1 build cycle. Then pick Track C or D based on which audience matters more (clinical buyers → C, individual physicians → D).

Tell me which track (or specific items) to implement and I'll build it.
