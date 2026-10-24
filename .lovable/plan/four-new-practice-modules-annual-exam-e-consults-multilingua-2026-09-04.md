# Four new practice modules: Annual Exam, E-Consults, Multilingual Instructions, Group Visits

Build four workflow modules doctors most often request, following the app's existing conventions: new `ViewType` keys, lazy-loaded views, sidebar entries, physician-scoped tables with RLS + grants, demo-mode fixtures, and mobile card-stack layouts (no horizontal-scroll tables).

## 1. Annual Health Exam workflow
- **Table** `health_exams`: physician_id, patient_id, exam_type (annual/periodic), exam_date, status (draft/completed), sections (jsonb: history, review of systems, exam findings, preventive plan), gaps_reviewed (jsonb), created/updated timestamps.
- **View** `AnnualExamView`: pick a patient → guided checklist that auto-pulls open care gaps, due immunizations, and overdue screenings (behavioral/SDOH) into one screen; completing the exam creates a signed-off note via the existing note pipeline and closes reviewed gaps.
- Entry points: sidebar section + button on Patient Detail.

## 2. E-Consults / second opinions
- **Tables**: `econsults` (physician_id, patient_id, specialty, specialist_name, question, status open/awaiting/answered/closed, billing_code, timestamps) and `econsult_messages` (econsult_id, author_role clinician/specialist, body, created_at) for the threaded written opinion.
- **View** `EconsultsView`: start a consult from the patient chart, write the clinical question, record the specialist's written reply in a thread, attach generated responses to the patient note, and mark billable (code captured for the superbill).

## 3. Multilingual patient instructions
- **Table** `patient_instructions`: physician_id, patient_id, note_id, language, content (translated after-visit summary/instructions), status, timestamps.
- **Edge function** `translate-instructions` (Lovable AI): takes the approved note/AVS text + target language, returns translated patient-friendly instructions; stored per language.
- **UI**: "Translate instructions" language picker on the note detail / after-visit summary, saved versions list, download/print, and the same translations surfaced in the patient portal.

## 4. Group visits / shared medical appointments
- **Tables**: `group_visits` (physician_id, title, topic, scheduled_at, location, status, shared_note) and `group_visit_attendees` (visit_id, patient_id, attendance status, individual note/billing flag).
- **View** `GroupVisitsView`: schedule a session, add patients from the roster, one shared topic note plus per-attendee check-in, and a per-participant billing line pushed to superbills.

## Technical details
- One migration creating all five tables with: FKs to patients/appointments where applicable, `physician_id`-scoped RLS policies, GRANTs to authenticated + service_role in the same migration, `update_updated_at_column()` triggers.
- `ViewType` keys: `annual-exam`, `econsults`, `group-visits` (+ patient-portal surface for translated instructions); readiness entries added to `src/lib/viewReadiness.ts` as `unreviewed` with honest notes; lazy imports in `Index.tsx`; sidebar links filtered by the existing gate.
- Demo mode: fixtures for all five tables so the demo dashboard/views render sample data via the existing demo client shim.
- Patient-facing pieces follow the existing portal RLS pattern (patient can read their own rows via portal account link).
- Mobile: roster lists and threads use card-stack layouts at <640px.

Build order: migration → annual exam → e-consults → group visits → multilingual translation function + portal surface → demo fixtures → build/typecheck verification.
