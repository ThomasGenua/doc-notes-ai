-- Vaccine lot inventory moves out of the browser and into the database.
--
-- src/components/medical/VaccineLotTrackerView.tsx kept the practice's whole
-- vaccine stock in localStorage under 'vaccine_lots_v1'. Unlike the other
-- localStorage migrations on this branch, the problem here is not that the data
-- is sensitive — a lot number and an expiry date are not PHI, and the record of
-- which patient received which lot already lives in public.immunizations. The
-- problem is that the screen's two jobs both depend on the data being shared
-- and durable, and localStorage is neither.
--
-- Expiry warning. The view flags lots inside 30 days of expiry, which is the
-- control standing between a fridge and a patient receiving an expired dose.
-- Held per-browser, that warning is absent for every clinician who did not
-- personally enter the lot, absent on a second workstation, and absent after a
-- cache clear — while the vials are still in the fridge. A safety check that is
-- silently missing is worse than one that was never offered, because the shelf
-- looks the same either way.
--
-- Stock counts. A practice has one fridge. Per-browser counts mean each
-- clinician decrements a private copy, so no number on the screen describes the
-- actual stock, and the first person to clear their cache silently resets the
-- inventory to empty.
--
-- Recall handling is the case that needs both: when a lot is recalled, the
-- question is "do we still have any" (this table) and "who received it"
-- (immunizations.lot_number). The second half was already durable; this is the
-- first.

CREATE TABLE IF NOT EXISTS public.vaccine_lots (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- public.users, not auth.users. The decouple migration moved accounts into
    -- public.users and left auth.users behind as an empty GoTrue-shaped table
    -- that only exists so the previous hosted database platform-era migrations still parse. A foreign
    -- key pointing at it can never be satisfied — see
    -- 20260812020000_pgx-panels-fk-fix.sql, which is the same mistake caught in
    -- a table that shipped.
    physician_id uuid REFERENCES public.users(id) ON DELETE CASCADE NOT NULL,
    -- Free text rather than a lookup. The product names in the picker are a
    -- convenience list that goes stale every season — Canadian and US
    -- formulations differ, and the influenza strain changes annually — so the
    -- column has to accept whatever is actually on the vial.
    vaccine text NOT NULL,
    manufacturer text,
    lot_number text NOT NULL,
    expiry_date date NOT NULL,
    quantity_on_hand integer NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
    -- Kept so "12 of 20 used" survives; the view has always shown it and it is
    -- the only wastage signal here.
    initial_quantity integer NOT NULL DEFAULT 0 CHECK (initial_quantity >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.vaccine_lots IS
  'Practice vaccine stock by lot. Drives expiry warnings; the record of administration to a patient is public.immunizations.';

GRANT SELECT, INSERT, UPDATE, DELETE ON public.vaccine_lots TO authenticated;
GRANT ALL ON public.vaccine_lots TO service_role;

ALTER TABLE public.vaccine_lots ENABLE ROW LEVEL SECURITY;

-- Scoped to the physician who entered the lot, matching every other table here.
--
-- This is a compromise worth naming: a fridge belongs to a practice, not to a
-- clinician, so the right scope is really the practice. This schema has no
-- practice or organisation entity — every clinical table is owned by a single
-- physician_id — and inventing one for the inventory screen alone would create
-- a second, contradictory ownership model. Physician-scoped is strictly better
-- than per-browser (durable, shared across that clinician's devices, backed up,
-- restorable) and stops short of a change that belongs in a wider design.
DROP POLICY IF EXISTS "Physicians can view their own vaccine lots" ON public.vaccine_lots;
CREATE POLICY "Physicians can view their own vaccine lots"
    ON public.vaccine_lots FOR SELECT
    TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can insert their own vaccine lots" ON public.vaccine_lots;
CREATE POLICY "Physicians can insert their own vaccine lots"
    ON public.vaccine_lots FOR INSERT
    TO authenticated WITH CHECK (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can update their own vaccine lots" ON public.vaccine_lots;
CREATE POLICY "Physicians can update their own vaccine lots"
    ON public.vaccine_lots FOR UPDATE
    TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can delete their own vaccine lots" ON public.vaccine_lots;
CREATE POLICY "Physicians can delete their own vaccine lots"
    ON public.vaccine_lots FOR DELETE
    TO authenticated USING (auth.uid() = physician_id);

-- The view lists a physician's lots soonest-expiry-first, which is also the
-- order the expiry warning is computed in.
CREATE INDEX IF NOT EXISTS idx_vaccine_lots_physician_expiry
  ON public.vaccine_lots (physician_id, expiry_date);

DROP TRIGGER IF EXISTS update_vaccine_lots_updated_at ON public.vaccine_lots;
CREATE TRIGGER update_vaccine_lots_updated_at
  BEFORE UPDATE ON public.vaccine_lots
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Deliberately NOT attached to audit_phi_change(). That trigger records access
-- to personal health information, and a lot of Fluzone in a fridge is not
-- anyone's health information — no patient is identified by any row here.
-- Attaching it would dilute the PHI audit trail with stock adjustments, which
-- makes the trail harder to read for the thing it exists to answer.
