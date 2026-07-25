# Analytics Dashboard (Track 4)

A physician-facing analytics view that surfaces productivity, quality, and revenue signals from data already in the database — no new schema required.

## Scope

New view `AnalyticsDashboardView` at sidebar entry "Analytics" (physician + admin roles). All queries scoped to `physician_id = auth.uid()`.

## Metric cards (top row)

- **Notes this week** — count from `patient_notes` (created_at ≥ start of week), with WoW delta.
- **Time saved** — `SUM(patient_notes.transcript_duration_sec)` mapped via a heuristic (avg 12 min manual note − actual dictation time). Displayed in hours.
- **Avg note turnaround** — median `updated_at − created_at` for `status='approved'` notes in last 30d.
- **Active patients** — distinct `patient_id` seen in appointments/notes last 30d.

## Charts (recharts, existing dep)

1. **Notes per day** — 30-day bar chart from `patient_notes.created_at`.
2. **Screening completion** — stacked bars: PHQ-9 / GAD-7 / SDOH completed per week (from `behavioral_screenings` + `sdoh_screenings`).
3. **Care gap burndown** — open vs. closed `care_gaps` over last 8 weeks.
4. **Claims funnel** — submitted → paid → denied counts from `claims.status` last 90d; denial rate % with trend arrow.

## Filters

- Date range picker (7d / 30d / 90d / custom) — drives all queries via a single `useAnalyticsRange` hook.
- Optional practice location filter if `practice_locations` rows exist for user.

## Export

Reuse `src/utils/summaryExports.ts` — add CSV + PDF export of the visible metric snapshot.

## Files

- `src/components/medical/AnalyticsDashboardView.tsx` (new)
- `src/hooks/useAnalyticsData.tsx` (new — batches the ~6 aggregate queries with react-query)
- `src/components/medical/AnalyticsMetricCard.tsx` (new, small)
- Register `analytics` in `ViewType`, `useRoleAccess`, sidebar, and lazy route in `Index.tsx`
- Extend `summaryExports.ts` with `exportAnalyticsSnapshot`

## Technical notes

- All aggregations run client-side over already-scoped SELECTs (physician RLS enforces isolation); no new RPCs needed for v1.
- Mobile: metric cards stack 2-col on `sm`, charts full-width with `ResponsiveContainer`.
- Uses semantic tokens only (`primary`, `success`, `warning`, `destructive`, `info`) — no hardcoded colors.
- Loading: `TableSkeleton` per card; empty state via existing `EmptyState`.

## Out of scope (future)

Cohort comparison vs. peer benchmarks, RVU trending (already exists in Revenue view), export scheduling.
