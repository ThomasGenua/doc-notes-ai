-- A profile created without a country is Canadian, not American.
--
-- profiles.country defaulted to 'US' from the Lovable-era migration that added
-- it. The sign-up form's choice never reached the row (a client-side upsert
-- ran before any session existed and failed), so every account took the
-- default: a clinician in Ontario was shown "Account region: US" at setup and
-- had a US practice created for them. register() now stores the chosen
-- country itself; this covers every other path that inserts a profile without
-- one — Google sign-in's first visit among them — for a product whose market
-- is Canada, and matches practices.country, which already defaults to 'CA'.
--
-- Existing rows are left as they are. Some are genuinely US, and a default
-- that was wrong does not say which ones were not.

ALTER TABLE public.profiles ALTER COLUMN country SET DEFAULT 'CA';
