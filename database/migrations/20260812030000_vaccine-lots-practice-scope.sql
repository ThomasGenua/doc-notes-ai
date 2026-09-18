-- Vaccine stock belongs to a fridge, and a fridge belongs to a practice.
--
-- 20260812010000 scoped this table to a single physician_id and justified it by
-- claiming the schema has no practice entity. That claim was wrong. This schema
-- has had `practices`, `practice_members` and `practice_locations` all along,
-- with an established RLS shape for sharing a row across a practice — see the
-- policies on task_templates, consent_forms, patient_feedback and
-- provider_messages, and `isPracticeMemberFor` in server/src/authz/policies.ts.
--
-- Physician scoping got the durability half right and the sharing half wrong,
-- which for this table is most of the point. Two clinicians drawing from the
-- same fridge each held a private count, so neither number described the stock
-- on the shelf; and the expiry warning — the control between a fridge and a
-- patient receiving an expired dose — still only reached whoever happened to
-- type the lot in.
--
-- location_id is separate from practice_id because a practice with two sites
-- has two fridges. It is nullable: a single-site practice has no use for it,
-- and forcing a choice there would be noise.

ALTER TABLE public.vaccine_lots
  ADD COLUMN IF NOT EXISTS practice_id uuid REFERENCES public.practices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS location_id uuid REFERENCES public.practice_locations(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.vaccine_lots.practice_id IS
  'Owning practice. Null for a solo clinician with no practice record, who reaches their own rows through physician_id.';
COMMENT ON COLUMN public.vaccine_lots.location_id IS
  'Which site holds the stock, for a multi-site practice. Null when the practice has one fridge.';

-- physician_id stays NOT NULL and keeps its meaning: who received the lot into
-- stock. It is the audit answer to "who entered this", and it is also the
-- access path for a clinician with no practice row — which is why the policies
-- below are `physician_id OR practice member` rather than practice-only.
-- Practice-only would make every existing row unreachable the moment this
-- migration ran, since none of them carries a practice_id.
COMMENT ON COLUMN public.vaccine_lots.physician_id IS
  'The clinician who received this lot into stock. Also the access path for a solo clinician with no practice record.';

CREATE INDEX IF NOT EXISTS idx_vaccine_lots_practice_expiry
  ON public.vaccine_lots (practice_id, expiry_date) WHERE practice_id IS NOT NULL;

-- Receiving the same lot of the same vaccine twice is a double entry, not a
-- second lot: the quantity should go up on the existing row. Enforcing it also
-- makes the one-time import from localStorage idempotent, so a clinician who
-- runs it twice — or in two tabs — does not end up with double the stock on
-- paper. Scoped per physician because that is the column guaranteed present.
CREATE UNIQUE INDEX IF NOT EXISTS uq_vaccine_lots_physician_vaccine_lot
  ON public.vaccine_lots (physician_id, vaccine, lot_number);

-- --- Policies -----------------------------------------------------------------
-- Replaced rather than added to: the originals were physician-only, so leaving
-- them in place alongside these would not widen access, but it would leave two
-- overlapping definitions of who may read a row and no single place to read the
-- answer.

DROP POLICY IF EXISTS "Physicians can view their own vaccine lots" ON public.vaccine_lots;
DROP POLICY IF EXISTS "Physicians can insert their own vaccine lots" ON public.vaccine_lots;
DROP POLICY IF EXISTS "Physicians can update their own vaccine lots" ON public.vaccine_lots;
DROP POLICY IF EXISTS "Physicians can delete their own vaccine lots" ON public.vaccine_lots;

CREATE POLICY "Practice members and owners can view vaccine lots"
    ON public.vaccine_lots FOR SELECT
    TO authenticated USING (
      auth.uid() = physician_id
      OR EXISTS (
        SELECT 1 FROM public.practice_members pm
         WHERE pm.practice_id = vaccine_lots.practice_id
           AND pm.user_id = auth.uid()
           AND pm.is_active = true
      )
    );

-- The insert check deliberately still pins physician_id to the caller. A member
-- may add stock to their practice, but not attribute the receipt to a colleague.
CREATE POLICY "Practice members can add vaccine lots"
    ON public.vaccine_lots FOR INSERT
    TO authenticated WITH CHECK (
      auth.uid() = physician_id
      AND (
        practice_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.practice_members pm
           WHERE pm.practice_id = vaccine_lots.practice_id
             AND pm.user_id = auth.uid()
             AND pm.is_active = true
        )
      )
    );

-- Update is the one that matters for shared stock: decrementing a dose is the
-- common write, and any member drawing from the fridge has to be able to do it.
CREATE POLICY "Practice members and owners can update vaccine lots"
    ON public.vaccine_lots FOR UPDATE
    TO authenticated USING (
      auth.uid() = physician_id
      OR EXISTS (
        SELECT 1 FROM public.practice_members pm
         WHERE pm.practice_id = vaccine_lots.practice_id
           AND pm.user_id = auth.uid()
           AND pm.is_active = true
      )
    );

CREATE POLICY "Practice members and owners can delete vaccine lots"
    ON public.vaccine_lots FOR DELETE
    TO authenticated USING (
      auth.uid() = physician_id
      OR EXISTS (
        SELECT 1 FROM public.practice_members pm
         WHERE pm.practice_id = vaccine_lots.practice_id
           AND pm.user_id = auth.uid()
           AND pm.is_active = true
      )
    );
