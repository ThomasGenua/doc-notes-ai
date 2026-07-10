
# Next Build: 4 High-Value Clinical Modules

All four leverage tables that already exist in the backend (`behavioral_screenings`, `sdoh_screenings`, `sdoh_factors`, `care_gaps`, `rpm_enrollments`, `rpm_readings`, `rpm_alerts`, `bhm_caseload`, `psych_consult_reviews`). This is primarily UI + wiring work — no new schema for phases 1, 3, 4; a small trigger for phase 2.

Suggested build order matches ROI and dependency chain.

---

## Phase 1 — CoCM Treatment-to-Target Trends
**View:** `behavioral-health` patient detail

- Line chart per instrument (PHQ-9, GAD-7, AUDIT-C) from `behavioral_screenings.total_score` over time
- Milestone markers:
  - **Response** — 50% score reduction from baseline (baseline = first score in current episode)
  - **Remission** — PHQ-9 <5, GAD-7 <5
  - **Not improving** — 10+ weeks since baseline with <50% drop → auto-flag for psych consult
- Summary strip: current score, delta vs baseline, weeks in treatment, status badge
- "Send to psych consult" button writes to `psych_consult_reviews`

## Phase 2 — SDOH → Auto Care Gaps + Z-Codes
**View:** `sdoh-screenings` submission + backend trigger

- Database trigger on `sdoh_screenings` insert: for each positive domain (food, housing, transport, utilities, safety), upsert a row in `care_gaps` with the matching Z-code (Z59.41 housing, Z59.4 food, Z59.82 transport, etc.) and link to the screening
- Also upsert `sdoh_factors` row (active) so the chart flag persists
- UI: SDOH submission page shows the generated gaps + Z-codes inline with a "Stage for next encounter" action that pins them to the superbill draft
- Care-gap list gets a "SDOH" filter chip

## Phase 3 — RPM Daily Review Dashboard
**View:** new `rpm-dashboard` (already in `ViewType`)

- Table of all `rpm_enrollments` with: latest reading, out-of-range badge (from `rpm_alerts`), adherence flag ("No reading in N days" from `rpm_readings.recorded_at`), device type
- Filters: alert severity, device type, adherence status
- Row click → patient RPM detail with trend chart and alert history
- **Time logging widget**: start/stop timer per patient, accumulates monthly minutes toward 99457 (20 min) / 99458 (each addl 20). Stored on `rpm_enrollments` as `monthly_minutes` (already present per column count) or new column if missing — will verify at build time
- Bulk "Mark reviewed" action

## Phase 4 — BH Care Manager Workqueue
**View:** existing `bhm-caseload`

- Caseload table from `bhm_caseload` joined to latest `behavioral_screenings`: patient, severity (from last score), last contact, next follow-up due, weeks in treatment, minutes logged this month
- Color-coded due badges (overdue red, due-this-week amber)
- Row actions: log contact (+ minute timer for 99492/99493/99494 billing tiers), schedule follow-up, escalate to psych consult
- Sort/filter by severity, overdue, unassigned

---

## Technical Notes

- All views lazy-loaded in `src/pages/Index.tsx` per project convention
- Charts: reuse Recharts (already in project via disease flowsheets)
- Time-logging: single reusable `<TimeLogger>` component used by RPM + BHM (persists to enrollment/caseload row)
- Card-stack mobile layouts throughout (per Core memory rule)
- Only one migration required (Phase 2 trigger); Phases 1/3/4 are pure UI + queries

## Scope Confirmation

Build all four in order, or would you like to ship Phase 1 first and reassess? Reply "all four" or name a starting phase.
