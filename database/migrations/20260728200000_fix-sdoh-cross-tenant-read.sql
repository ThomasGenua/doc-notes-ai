-- CRITICAL: removes cross-tenant read access to social-determinants data, and
-- closes the last instances of the shared-email portal ambiguity.
--
-- ---------------------------------------------------------------------------
-- 1. Cross-tenant SDOH reads
-- ---------------------------------------------------------------------------
-- Migration 20260629142721 created two policies per SDOH table: a permissive
-- "viewable by authenticated users" SELECT (USING (true)) and an equally
-- permissive "editable by authenticated users" FOR ALL.
--
-- Migration 20260629142956, four minutes later, was a hardening pass. It
-- dropped the *editable* policies and replaced them with correctly scoped
-- physician policies — but it never dropped the *viewable* ones. Because RLS
-- policies are OR'd, the scoped SELECT policies it added grant nothing extra:
-- USING (true) already permits everything. The result is that any
-- authenticated user can read every patient's SDOH screenings, factors and
-- referrals across the entire platform.
--
-- This is not theoretical. SdohScreeningView.tsx queries sdoh_factors filtered
-- only by status='active', with no physician predicate, relying entirely on
-- RLS — so that view has been listing other practices' patients.
--
-- SDOH data covers housing instability, food insecurity, interpersonal
-- safety, substance use and financial strain. It is personal health
-- information under PIPEDA and the provincial health-information statutes,
-- and among the most stigmatizing categories in the record.
--
-- The correctly scoped physician policies from 20260629142956 and the portal
-- patient policies from 20260728180000 already exist, so dropping these leaves
-- legitimate access intact.

DROP POLICY IF EXISTS "Screenings viewable by authenticated users" ON public.sdoh_screenings;
DROP POLICY IF EXISTS "SDOH factors viewable by authenticated users" ON public.sdoh_factors;
DROP POLICY IF EXISTS "Referrals viewable by authenticated users" ON public.sdoh_referrals;

-- ---------------------------------------------------------------------------
-- 2. Shared-email ambiguity on screening tables
-- ---------------------------------------------------------------------------
-- 20260629144906 scoped the portal's screening policies with
--   JOIN auth.users u ON u.email = p.email
-- which is the same defect fixed in 20260728160000 for portal_messages and
-- patient_payments, written in a different shape. patients.email has no
-- uniqueness constraint, so household members sharing an email match each
-- other's rows — here covering PHQ-9, GAD-7 and PRAPARE responses.
--
-- Re-pointed at private.current_portal_patient_id(), which resolves through
-- the unique patient_portal_accounts.email and honours is_active. The
-- completed_by = 'patient' check is kept so a portal submission cannot be
-- passed off as clinician-completed.
--
-- The helper-based SELECT policies added in 20260728180000 already cover
-- patient reads on both tables, so these drops are not replaced with new
-- SELECT policies.

DROP POLICY IF EXISTS "Patients can view own SDOH screenings" ON public.sdoh_screenings;
DROP POLICY IF EXISTS "Patients can view own behavioral screenings" ON public.behavioral_screenings;

DROP POLICY IF EXISTS "Patients can insert own SDOH screenings" ON public.sdoh_screenings;
CREATE POLICY "Patients can insert own SDOH screenings"
ON public.sdoh_screenings FOR INSERT TO authenticated
WITH CHECK (
  completed_by = 'patient'
  AND patient_id = private.current_portal_patient_id()
);

DROP POLICY IF EXISTS "Patients can insert own behavioral screenings" ON public.behavioral_screenings;
CREATE POLICY "Patients can insert own behavioral screenings"
ON public.behavioral_screenings FOR INSERT TO authenticated
WITH CHECK (
  completed_by = 'patient'
  AND patient_id = private.current_portal_patient_id()
);
