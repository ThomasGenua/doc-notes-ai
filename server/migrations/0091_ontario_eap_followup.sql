-- Reuse patient-owned, versioned care cases and the existing daily worklist. No live filing.
ALTER TABLE public.care_cases DROP CONSTRAINT care_cases_kind_check;
ALTER TABLE public.care_cases ADD CONSTRAINT care_cases_kind_check CHECK(kind IN ('discharge','renewal','condition','referral','decision','consultation','discrepancy','response','eap'));
