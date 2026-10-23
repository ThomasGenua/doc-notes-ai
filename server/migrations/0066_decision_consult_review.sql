-- Extend the existing owned, versioned clinical workspace and its source lineage.
-- No new generic CRUD access, automatic clinical decisions or external transport.
ALTER TABLE public.care_cases DROP CONSTRAINT care_cases_kind_check;
ALTER TABLE public.care_cases ADD CONSTRAINT care_cases_kind_check
  CHECK(kind IN ('discharge','renewal','condition','referral','decision','consultation'));
