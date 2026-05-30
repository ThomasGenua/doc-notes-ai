# Order Sets v2 — Auto-fire on Problem List

When a clinician adds a problem to a patient's problem list, automatically surface matching order sets as a one-click apply dialog.

## Database (migration)

Extend `order_sets`:
- `auto_fire boolean default false`
- `trigger_icd_codes text[] default '{}'` (multi-code triggers beyond `icd_code`)
- `trigger_keywords text[] default '{}'` (case-insensitive substring match on problem name)
- GIN index on `trigger_icd_codes`

New `order_set_fires` table:
- `id, physician_id, patient_id, patient_name, order_set_id, problem_id (nullable), trigger_reason text`
- `status text` — `suggested | applied | dismissed`
- `applied_items jsonb` (which items the user chose to apply)
- `created_at, resolved_at`
- RLS: physician owns rows (`auth.uid() = physician_id`)
- Grants: `authenticated` CRUD, `service_role` ALL

## Frontend

**`OrderSetsView.tsx`** — edit dialog gains:
- Switch: "Auto-fire when matching diagnosis added to problem list"
- Tag input: additional trigger ICD codes (comma-separated → array)
- Tag input: trigger keywords (matches problem name contains)
- List row: bolt icon badge when `auto_fire = true`

**`PatientProblemsView.tsx`** — after a successful problem insert:
1. Query `order_sets` for current physician where `auto_fire = true` AND any of:
   - `icd_code = newProblem.icd_code`
   - `newProblem.icd_code = ANY(trigger_icd_codes)`
   - any `trigger_keywords` element is contained in `lower(problem_name)`
2. Filter out sets already fired for this `(patient_id, order_set_id)` within last 30 days
3. If matches exist, open `<OrderSetFireDialog>`

**New `OrderSetFireDialog.tsx`**:
- Header: "Suggested Order Sets for {problem_name}"
- For each matched set: checklist of all items pre-checked, grouped by type (lab/medication/referral/task)
- "Apply selected" → insert into `lab_orders`, `prescriptions`, `tasks` as appropriate (referrals become tasks of type `referral`) + insert `order_set_fires` row with `status = applied`, `applied_items`
- "Dismiss" → insert `order_set_fires` row with `status = dismissed`
- Toast on apply summarizing counts

## Out of scope
- Editing the order set item structure itself
- Auto-firing from encounter/assessment ICDs (only problem list)
- Per-patient suppression preferences
- Sidebar nav changes (Order Sets entry already exists)

## Files
- New migration (schema + grants + RLS)
- Edit `src/components/medical/OrderSetsView.tsx`
- Edit `src/components/medical/PatientProblemsView.tsx`
- New `src/components/medical/OrderSetFireDialog.tsx`
- `types.ts` regenerates from migration
