-- The four tables added on 2026-09-04 cannot accept a single row.
--
-- `health_exams`, `econsults`, `patient_instructions` and `group_visits` each
-- declare `physician_id uuid REFERENCES auth.users(id)`. Under Supabase that
-- was where accounts lived. Here `auth.users` is an empty compatibility shim,
-- kept only so the Supabase-era migrations still parse, and nothing writes to
-- it — so every insert carrying a physician violates the constraint and the
-- four screens behind these tables can save nothing at all.
--
-- This is the third time this exact bug has shipped. It is what
-- `check:schema` was written for, after `pgx_panels.physician_id` made the
-- store behind the DPYD prescribing alert silently unwritable; the check has
-- been failing on main since these tables landed, which is why the Database
-- job never reached `check:types` or `check:queries` to report the rest.
--
-- The migration that created them says so in its own header — "physician_id ->
-- auth.users ON DELETE SET NULL" is written down as the convention being
-- followed. It is not the convention: every clinical table written since
-- 20260812010000 references `public.users(id)`.
--
-- Dropping and recreating rather than ALTER ... VALIDATE, because there is
-- nothing to validate. No row satisfying the old constraint can exist, so no
-- row can fail the new one.

ALTER TABLE public.health_exams
  DROP CONSTRAINT IF EXISTS health_exams_physician_id_fkey;
ALTER TABLE public.health_exams
  ADD CONSTRAINT health_exams_physician_id_fkey
  FOREIGN KEY (physician_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE public.econsults
  DROP CONSTRAINT IF EXISTS econsults_physician_id_fkey;
ALTER TABLE public.econsults
  ADD CONSTRAINT econsults_physician_id_fkey
  FOREIGN KEY (physician_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE public.patient_instructions
  DROP CONSTRAINT IF EXISTS patient_instructions_physician_id_fkey;
ALTER TABLE public.patient_instructions
  ADD CONSTRAINT patient_instructions_physician_id_fkey
  FOREIGN KEY (physician_id) REFERENCES public.users(id) ON DELETE SET NULL;

-- group_visits.physician_id is NOT NULL ON DELETE CASCADE, unlike the other
-- three. Kept as it was declared; only the target changes.
ALTER TABLE public.group_visits
  DROP CONSTRAINT IF EXISTS group_visits_physician_id_fkey;
ALTER TABLE public.group_visits
  ADD CONSTRAINT group_visits_physician_id_fkey
  FOREIGN KEY (physician_id) REFERENCES public.users(id) ON DELETE CASCADE;
