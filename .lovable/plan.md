# Verify and harden the four new modules

The annual exams, e-consults, group visits, and translated-instructions features are built and type-clean but never exercised end to end. This plan verifies each against the live preview, fixes what breaks, and confirms the translation edge function works with real auth.

## 1. Edge function first: `translate-instructions`
- Call it with no auth and with a bad body — expect clean 401/400 responses, not 500s.
- Call it signed in as the real preview user with a real instruction row: confirm the Lovable AI call translates, the row's `status` moves to `translated`, and errors land in `error_message`.
- Fix anything found (status transitions, service-role write-back, supported-language validation).

## 2. Drive each view in a real browser (signed in)
- **Annual Exams**: start an exam from a real patient, toggle checklist items and screenings, edit notes, complete the exam; confirm optimistic updates and error rollback paths don't leave the UI lying.
- **E-Consults**: create a consult (question becomes the first thread message), post a specialist answer, Close & Bill (verify billing code chosen), and cancel — confirm status transitions and that only the requesting clinician can reply.
- **Group Visits**: schedule a session, add attendees, mark attendance and billing, complete the session — confirm attendee writes and the shared note save.
- **Translated instructions**: from a saved note, open the dialog, create a translation, review it, release it to the portal; confirm the released row appears in the portal's new Instructions tab and unreleased rows don't.
- Check each screen at mobile width (card layouts, no horizontal scroll) and in demo mode (fixtures render, writes are blocked gracefully).

## 3. Fix what breaks
- Likely candidates: RLS insert policy gaps on `econsult_messages` / `group_visit_attendees`, missing `patient_name` handling in real (non-demo) data, demo-shim write errors surfacing as raw toasts, portal tab showing for patients with no released instructions.
- Every fix keeps the existing conventions: physician-scoped RLS, error-checked writes, semantic theme tokens.

## 4. Re-verify
- Typecheck, unit tests (`viewReadiness`, `useRoleAccess`), and a production build must all pass clean.
- Update `src/lib/viewReadiness.ts` notes for the three views to record what was actually verified (screens exercised, remaining gaps) without inflating their review status beyond what a browser pass supports.
