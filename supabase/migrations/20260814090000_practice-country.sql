-- Gives a practice the jurisdiction columns its code has been reading for
-- months, and which no migration ever created.
--
-- `usePracticeJurisdiction` has been running
--
--     select country from practices where owner_id = <user>
--
-- since the jurisdiction work landed. `practices` has neither column. It was
-- created with id/name/address/phone/email/website/tax_id/npi and nothing has
-- altered it since, and a user is linked to a practice through
-- `practice_members` — which is what every RLS policy on the table already
-- uses. So that query returned `column t.owner_id does not exist`, a 500, on
-- every single call.
--
-- The hook swallows a failed read deliberately: "No practice row yet, or the
-- read failed: the default stands", which is the safer direction because the
-- modules it withholds are the ones whose output leaves the building. The
-- consequence is that the failure was completely silent. Every practice on
-- every deployment has been DEFAULT_JURISDICTION since the feature shipped,
-- with no way for anyone to change it, and nothing anywhere said so.
--
-- It stayed invisible to the compiler because src/integrations/supabase/types.ts
-- declares `country` on `practices` — along with `subdivision`, `currency`,
-- `diagnosis_system`, `procedure_system` and `fee_schedule`. The generated
-- types were edited to describe a schema that was never written, so every call
-- site type-checked against columns that do not exist.
--
-- Two of those six are real per-practice facts and are created here:
--
--   country      the billing jurisdiction. NOT NULL DEFAULT 'CA' because CA is
--                already what an unset practice resolves to
--                (DEFAULT_JURISDICTION in src/lib/jurisdiction.ts), so
--                backfilling every existing row to 'CA' changes no behaviour —
--                it only makes the current state explicit.
--   subdivision  province or territory in Canada, state in the US. Genuinely
--                per-practice and not derivable from the country.
--
-- The other four are NOT created, and are removed from types.ts in the same
-- change. `currency`, `diagnosis_system` and `procedure_system` are already
-- derived from the country code by the JURISDICTIONS map — CA is CAD and
-- ICD-10-CA by definition. A column holding them could disagree with the code
-- that computes them, and then two places would claim to know what currency a
-- practice bills in. `fee_schedule` is a different thing entirely: fee
-- schedules are rows in the `fee_schedules` table, which already exists.
--
-- The CHECK on country exists because an uninterpretable value does not fail
-- loudly — jurisdictionOf() falls through its lookup to the default — so a US
-- practice whose country was written as 'USA' would quietly lose its billing
-- screens. Adding a third jurisdiction already means editing the JURISDICTIONS
-- map, so requiring a migration alongside it is honest rather than restrictive.

ALTER TABLE public.practices
  ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT 'CA',
  ADD COLUMN IF NOT EXISTS subdivision text;

ALTER TABLE public.practices
  DROP CONSTRAINT IF EXISTS practices_country_supported;
ALTER TABLE public.practices
  ADD CONSTRAINT practices_country_supported CHECK (country IN ('CA', 'US'));

COMMENT ON COLUMN public.practices.country IS
  'Billing jurisdiction: CA or US, matching JurisdictionCode in src/lib/jurisdiction.ts. Constrained because an unrecognised value silently falls back to the default rather than erroring.';

COMMENT ON COLUMN public.practices.subdivision IS
  'Province or territory (CA) / state (US). Free text: the label to show for it comes from the jurisdiction, not from this column.';
