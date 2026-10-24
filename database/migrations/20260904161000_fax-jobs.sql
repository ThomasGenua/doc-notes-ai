-- Outbound fax jobs.
--
-- Referrals in Ontario still move by fax, and "it was faxed" has the same
-- evidentiary problem as "it was exported to the EMR": a person saying so is
-- not a record. This table is written by the server's /fax routes only in the
-- sense that sending happens there — rows are readable by their physician so
-- the screen can show a queue that tells the truth:
--
--   queued → sending → sent | failed
--
-- A job stays queued when no fax provider is configured (FAX_PROVIDER unset),
-- mirroring the lab interface: the honest state is "not sent", never a
-- success toast over nothing. The document content itself is not stored here
-- — only a hash — because the referral letter already lives on the entities
-- it was built from, and a second copy is a second thing to purge.

CREATE TABLE IF NOT EXISTS public.fax_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id),
  patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  recipient_name text NOT NULL,
  -- Digits only after normalization; 10 or 11 (leading 1) for NANP numbers.
  recipient_fax text NOT NULL CHECK (recipient_fax ~ '^[0-9]{10,11}$'),
  document_kind text NOT NULL CHECK (document_kind IN (
    'referral', 'prescription', 'letter', 'other'
  )),
  subject text NOT NULL,
  -- SHA-256 of the exact text handed to the provider.
  body_sha256 text NOT NULL,
  page_estimate integer NOT NULL DEFAULT 1 CHECK (page_estimate >= 1),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued', 'sending', 'sent', 'failed'
  )),
  -- The provider's own job identifier, for support calls.
  provider_job_id text,
  failure_detail text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.fax_jobs IS
  'Outbound fax ledger. queued means no configured provider has accepted the job yet; sent means the provider accepted it, which is delivery to the provider, not to the recipient''s paper tray.';

CREATE INDEX IF NOT EXISTS idx_fax_jobs_physician
  ON public.fax_jobs (physician_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fax_jobs_patient
  ON public.fax_jobs (patient_id);

ALTER TABLE public.fax_jobs ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON public.fax_jobs TO authenticated;
GRANT ALL ON public.fax_jobs TO service_role;

DROP POLICY IF EXISTS "Physicians can view their own fax jobs" ON public.fax_jobs;
CREATE POLICY "Physicians can view their own fax jobs"
  ON public.fax_jobs FOR SELECT
  TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can create their own fax jobs" ON public.fax_jobs;
CREATE POLICY "Physicians can create their own fax jobs"
  ON public.fax_jobs FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can update their own fax jobs" ON public.fax_jobs;
CREATE POLICY "Physicians can update their own fax jobs"
  ON public.fax_jobs FOR UPDATE
  TO authenticated
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id);

-- A fax names a patient and where they are being sent: PHI, audited.
DROP TRIGGER IF EXISTS audit_fax_jobs_changes ON public.fax_jobs;
CREATE TRIGGER audit_fax_jobs_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.fax_jobs
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();

DROP TRIGGER IF EXISTS fax_jobs_updated_at ON public.fax_jobs;
CREATE TRIGGER fax_jobs_updated_at
  BEFORE UPDATE ON public.fax_jobs
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
