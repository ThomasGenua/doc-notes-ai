# Evidence module — Phase 2

Implement all four selected enhancements.

## 1. Save & revisit history

**New table** `evidence_queries` (migration):
- `id uuid pk`, `user_id uuid not null` (auth.uid), `patient_id uuid null` (patients.id, on delete set null), `question text`, `answer text`, `citations jsonb`, `filters jsonb`, `created_at timestamptz default now()`
- GRANTs: `SELECT, INSERT, DELETE` to `authenticated`; `ALL` to `service_role`
- RLS: owner-only (`user_id = auth.uid()`) for select/insert/delete

**Client changes** (`EvidenceView.tsx`):
- On successful search, insert row via supabase client
- New "History" drawer (Sheet) button in header — lists prior queries with question, timestamp, patient chip
- Click a history row → reload into results pane
- Per-row delete

## 2. Patient-context "Evidence for this patient" button

- Extend `EvidenceView` to accept optional `patientId` prop
- New helper `buildPatientContext(patientId)` — fetches active `patient_problems`, active `prescriptions`, last 5 `lab_results`, allergies from `patients`; formats as compact text block
- When `patientId` present: show a patient chip in the search card, pass `patientContext` to the edge function (already supported)
- Add "Evidence for this patient" button on `PatientChartView` (or the current patient detail view) that routes to Evidence with `patientId` state and auto-runs a default query: "What does the latest evidence say for this patient's active problems and current medications?"

## 3. Citation upgrade for DDx / CDS / Treatment

- Update three edge function prompts (`differential-diagnosis`, `clinical-decision-support`, `treatment-suggestions`) to require JSON output with a `citations: [{n, title, source, url}]` array alongside existing fields
- Update client renderers in the corresponding medical views to render `<CitationList citations={...} />` in a "Sources" footer
- Keep existing UI intact; citations render only when present (backward-safe)

## 4. Copy-to-note integration

- New "Save to patient note" button on each Evidence result card (visible only when a patient is selected)
- Inserts into `patient_notes` with `note_type='evidence'`, `content` = question + answer + formatted sources, `physician_id = auth.uid()`, `patient_id`
- Toast confirms; provides a link to open the note

## Technical notes

- Reuse existing `CitationList` component
- No new dependencies
- Filters JSON stored alongside history so re-runs restore the search context
- All new UI follows existing mobile card-stack pattern

## Files

**Created**
- `supabase/migrations/<ts>_evidence_queries.sql`

**Modified**
- `src/components/medical/EvidenceView.tsx` (history drawer, patient context, save-to-note)
- `src/pages/Index.tsx` (accept patient context navigation to Evidence)
- Patient chart view (add "Evidence for this patient" button — will identify the exact file during build)
- `supabase/functions/differential-diagnosis/index.ts`
- `supabase/functions/clinical-decision-support/index.ts`
- `supabase/functions/treatment-suggestions/index.ts`
- Corresponding client views that render those three functions' results (identified during build)
