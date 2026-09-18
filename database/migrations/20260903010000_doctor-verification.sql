ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS professional_verification_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS professional_verification_deadline timestamptz NOT NULL DEFAULT (now() + interval '5 days'),
  ADD COLUMN IF NOT EXISTS professional_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS professional_verification_notes text;

DO $$ BEGIN
  ALTER TABLE public.users ADD CONSTRAINT users_professional_verification_status_check
    CHECK (professional_verification_status IN ('pending', 'verified', 'rejected'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS province text,
  ADD COLUMN IF NOT EXISTS licensing_college text;

CREATE INDEX IF NOT EXISTS idx_users_pending_professional_verification
  ON public.users (professional_verification_deadline)
  WHERE professional_verification_status = 'pending';

COMMENT ON COLUMN public.users.professional_verification_deadline IS
  'Account access remains available until this time while professional credentials are reviewed.';
