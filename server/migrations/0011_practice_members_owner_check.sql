-- No self-enrolment as owner of somebody else's practice.
--
-- Ported from the practice_members section of main's
-- supabase/migrations/20260916120000_write-policies-check-patient-ownership.sql
-- (commit f39ea2b7). Only that section; the patient-ownership write policies in
-- the same file are not part of this port.
--
-- The INSERT policy from 20260102211411 allowed
--
--     is_practice_admin(auth.uid(), practice_id)
--     OR (user_id = auth.uid() AND role = 'owner')
--
-- with practice_id unconstrained in the second branch. So any signed-in user
-- could insert one row making themselves `owner` of ANY practice, after which
-- private.is_practice_admin() (which reads only practice_members) is true for them:
-- they can update the practice, add and remove its members, and pass every
-- practice-member policy (consent_forms, patient_feedback, provider_messages,
-- task_templates, vaccine_lots ...). practices' own INSERT was tightened to
-- `created_by = auth.uid()` in 20260814093000; this side was not.
--
-- Now owner self-enrolment is limited to a practice the caller created. The
-- admin branch is unchanged, as are the SELECT/UPDATE/DELETE policies, so
-- create_practice() (which inserts the creator's owner row under RLS) and
-- admins adding members keep working exactly as before.
--
-- Existing practice_members rows are not touched.

DROP POLICY IF EXISTS "Admins can manage practice members" ON public.practice_members;
CREATE POLICY "Admins can manage practice members"
  ON public.practice_members FOR INSERT
  WITH CHECK (
    private.is_practice_admin(auth.uid(), practice_id)
    OR (
      user_id = auth.uid()
      AND role = 'owner'
      AND EXISTS (
        SELECT 1 FROM public.practices pr
         WHERE pr.id = practice_members.practice_id
           AND pr.created_by = auth.uid()
      )
    )
  );
