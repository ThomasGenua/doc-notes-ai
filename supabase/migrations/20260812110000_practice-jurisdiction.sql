-- Jurisdiction as a property of the practice.
--
-- Issue #10. There was already a country setting — useCountry, in localStorage,
-- defaulting to 'US'. Two things are wrong with that beyond the default.
--
-- It is per-browser. Which country a practice bills in is a fact about the
-- practice, not a preference of whoever is sitting at the workstation, and
-- storing it client-side means two clinicians in the same clinic can disagree
-- about it.
--
-- And it is a label rather than a behaviour. Choosing Canada changed the units
-- and printed the words "Provincial Fee Codes" while the navigation kept
-- offering MIPS, EDI 837 export, ERA import, CPT lookup and payer management.
-- A Canadian clinic that set its country correctly was shown a US revenue-cycle
-- product and told it was configured for Canada — which is worse than no
-- setting at all, because it invites someone to use screens whose output goes
-- to a clearinghouse that has no relationship with them.
--
-- CANADA IS THE DEFAULT, and that is not a guess: the landing page says "Built
-- for Canadian family practice", the privacy policy is written around PIPEDA
-- and provincial health-information acts, and the signup form defaults to CA.
-- The previous 'US' default contradicted all three. The United States remains
-- fully supported — it is a value of this column, not a fork.

ALTER TABLE public.practices
  ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT 'CA'
    CHECK (country IN ('CA', 'US')),
  -- Province or state. Named for neither, because it is both depending on the
  -- row; src/lib/jurisdiction.ts carries the label to show.
  ADD COLUMN IF NOT EXISTS subdivision text,
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'CAD'
    CHECK (currency IN ('CAD', 'USD')),
  -- Stored rather than derived from country, because they are separable in
  -- principle and because a value a clinician can read back is better than one
  -- reconstructed by whichever screen happens to need it.
  ADD COLUMN IF NOT EXISTS diagnosis_system text NOT NULL DEFAULT 'ICD-10-CA',
  ADD COLUMN IF NOT EXISTS procedure_system text NOT NULL DEFAULT 'Provincial fee schedule',
  -- The provincial plan a practice bills, where that applies: OHIP, MSP, RAMQ,
  -- AHCIP. Null in the US, and null in Canada until someone sets it.
  ADD COLUMN IF NOT EXISTS fee_schedule text;

COMMENT ON COLUMN public.practices.country IS
  'Billing jurisdiction. Decides which regulatory modules exist for this practice — see src/lib/jurisdiction.ts. Defaults to CA, which is what this product is built for.';
COMMENT ON COLUMN public.practices.subdivision IS
  'Province/territory in Canada, state in the US. The label to display comes from src/lib/jurisdiction.ts.';

-- Existing rows keep the column defaults, which is the honest outcome: nobody
-- recorded a jurisdiction for them, and Canada is what this product is for. A
-- US practice sets one field.
--
-- Deliberately NOT inferred from the localStorage 'selected_country' value —
-- that is per-browser and was defaulting to US regardless of the practice, so
-- reading it would migrate a guess into the database and make it look decided.
