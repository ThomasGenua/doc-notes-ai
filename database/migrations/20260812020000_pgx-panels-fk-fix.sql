-- pgx_panels.physician_id pointed at a table that is always empty.
--
-- 20260811130000 created the table with
--
--   physician_id uuid REFERENCES auth.users(id) ON DELETE SET NULL
--
-- which was right under previous hosted database platform, where auth.users held the accounts. It is
-- wrong here. The decouple migration moved accounts into public.users, and the
-- standalone bootstrap keeps auth.users only as an empty GoTrue-shaped table so
-- the 64 previous hosted database platform-era migrations still parse and auth.uid() has something to
-- describe. Nothing writes to it. Twenty-one foreign keys in this schema point
-- at public.users; this was the only one left pointing at auth.users.
--
-- The consequence is total rather than partial: every INSERT into pgx_panels
-- carrying a physician_id violates the constraint, so no pharmacogenomic panel
-- can be saved at all. That is the table behind the CYP2C19/DPYD prescribing
-- alerts — the check that is supposed to stop a fluorouracil prescription for a
-- DPYD poor metaboliser — so the safety feature it feeds has no way to hold the
-- data it reads.
--
-- It did not show up in testing because the panels UI was only ever exercised
-- against fixtures, and a typecheck cannot see a foreign key. It surfaced while
-- adding vaccine_lots, which copied the same pattern from the same file.
--
-- ON DELETE SET NULL is kept rather than switched to CASCADE: a genetic result
-- should outlive the departure of the clinician who recorded it. It is the
-- patient's result, and patient_id already cascades.

ALTER TABLE public.pgx_panels
  DROP CONSTRAINT IF EXISTS pgx_panels_physician_id_fkey;

ALTER TABLE public.pgx_panels
  ADD CONSTRAINT pgx_panels_physician_id_fkey
  FOREIGN KEY (physician_id) REFERENCES public.users(id) ON DELETE SET NULL;
