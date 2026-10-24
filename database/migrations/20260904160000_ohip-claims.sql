-- OHIP claims and MC EDT batch ledger.
--
-- Ontario physicians bill the provincial plan by uploading a fixed-width
-- claims batch file to MC EDT (Medical Claims Electronic Data Transfer)
-- through their GO Secure account. There is no API in the pilot's reach and
-- no clearinghouse: the file is generated here, the clinician uploads it, and
-- the ministry answers days later with batch edit reports and a remittance
-- advice. The tables therefore record what this system can actually know:
--
--   draft → ready → batched → submitted → paid | rejected
--
-- "batched" means a file containing this claim was generated. "submitted" is
-- the clinician's attestation that the file was uploaded — the same honesty
-- rule as emr_handoffs, where generating an artifact is never treated as
-- proof it arrived. "paid"/"rejected" are set from the remittance advice by
-- the clinician until an RA importer exists.
--
-- Service items (fee code, count, fee, service date) live as JSONB on the
-- claim rather than a child table: they are only ever read and written with
-- their claim, the server validates their shape before a file is built, and a
-- second PHI table is a second set of policies to hold correct.

CREATE TABLE IF NOT EXISTS public.ohip_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  -- The visit this claim bills, when it was born from one.
  note_id uuid REFERENCES public.patient_notes(id) ON DELETE SET NULL,
  -- Ten digits, mod-10 checked at the application layer. Stored per claim
  -- because patients carries no health-card column and a claim must reproduce
  -- exactly what was on the card at the time of service.
  health_number text NOT NULL CHECK (health_number ~ '^[0-9]{10}$'),
  -- One or two letters on newer cards; empty for red-and-white cards.
  version_code text NOT NULL DEFAULT '' CHECK (version_code ~ '^[A-Z]{0,2}$'),
  patient_dob date NOT NULL,
  -- HCP: pay the provider. RMB: reciprocal (out-of-province patient). WCB is
  -- deliberately absent — those claims do not go through MC EDT.
  payment_program text NOT NULL DEFAULT 'HCP' CHECK (payment_program IN ('HCP', 'RMB')),
  payee text NOT NULL DEFAULT 'P' CHECK (payee IN ('P', 'S')),
  referring_provider_number text NOT NULL DEFAULT '' CHECK (referring_provider_number ~ '^[0-9]{0,6}$'),
  -- Master number of the facility where the service was rendered, if any.
  facility_number text NOT NULL DEFAULT '' CHECK (facility_number ~ '^[0-9A-Z]{0,4}$'),
  admission_date date,
  -- 0000 unless the ministry has assigned a service-location indicator.
  service_location text NOT NULL DEFAULT '' CHECK (service_location ~ '^[A-Z]{0,4}$'),
  -- [{ "feeCode": "A007A", "feeCents": 3745, "services": 1,
  --    "serviceDate": "2026-09-04", "diagnosticCode": "250" }, ...]
  -- Shape enforced by the server before a batch file is built.
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft', 'ready', 'batched', 'submitted', 'paid', 'rejected'
  )),
  batch_id uuid,
  -- What the remittance advice or batch edit report said, verbatim enough to
  -- act on. Free text because the ministry's explanatory codes arrive on paper
  -- and PDF as often as in files.
  disposition text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.ohip_claims IS
  'OHIP fee-for-service claims destined for an MC EDT batch file. Generating a file is not a submission: submitted is the clinician''s attestation that the file was uploaded through GO Secure.';

CREATE TABLE IF NOT EXISTS public.ohip_claim_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id),
  -- Four-digit sequence inside the batch identification field, unique per
  -- physician per creation date by convention; the ministry rejects true
  -- duplicates so the pair is constrained here too.
  batch_date date NOT NULL DEFAULT CURRENT_DATE,
  batch_sequence integer NOT NULL CHECK (batch_sequence BETWEEN 1 AND 9999),
  group_number text NOT NULL CHECK (group_number ~ '^[0-9A-Z]{4}$'),
  provider_number text NOT NULL CHECK (provider_number ~ '^[0-9]{6}$'),
  specialty_code text NOT NULL CHECK (specialty_code ~ '^[0-9]{2}$'),
  moh_office_code text NOT NULL DEFAULT 'P' CHECK (moh_office_code ~ '^[A-Z]$'),
  file_name text NOT NULL,
  -- SHA-256 of the generated file, so the ledger can say which bytes were
  -- handed to the ministry if a dispute arrives months later.
  file_sha256 text NOT NULL,
  claim_count integer NOT NULL CHECK (claim_count > 0),
  total_fee_cents bigint NOT NULL CHECK (total_fee_cents >= 0),
  status text NOT NULL DEFAULT 'generated' CHECK (status IN ('generated', 'submitted')),
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (physician_id, batch_date, batch_sequence)
);

COMMENT ON TABLE public.ohip_claim_batches IS
  'One row per generated MC EDT claims file. submitted is set when the clinician attests the upload, never by generation.';

ALTER TABLE public.ohip_claims
  ADD CONSTRAINT ohip_claims_batch_fk
  FOREIGN KEY (batch_id) REFERENCES public.ohip_claim_batches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_ohip_claims_physician_status
  ON public.ohip_claims (physician_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ohip_claims_patient
  ON public.ohip_claims (patient_id);
CREATE INDEX IF NOT EXISTS idx_ohip_claim_batches_physician
  ON public.ohip_claim_batches (physician_id, created_at DESC);

ALTER TABLE public.ohip_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ohip_claim_batches ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ohip_claims TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ohip_claim_batches TO authenticated;
GRANT ALL ON public.ohip_claims TO service_role;
GRANT ALL ON public.ohip_claim_batches TO service_role;

DROP POLICY IF EXISTS "Physicians can view their own OHIP claims" ON public.ohip_claims;
CREATE POLICY "Physicians can view their own OHIP claims"
  ON public.ohip_claims FOR SELECT
  TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can create their own OHIP claims" ON public.ohip_claims;
CREATE POLICY "Physicians can create their own OHIP claims"
  ON public.ohip_claims FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can update their own OHIP claims" ON public.ohip_claims;
CREATE POLICY "Physicians can update their own OHIP claims"
  ON public.ohip_claims FOR UPDATE
  TO authenticated
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id);

-- Only a claim no file has ever named may be deleted; everything past draft
-- is a ledger entry and survives as its status.
DROP POLICY IF EXISTS "Physicians can delete their own draft OHIP claims" ON public.ohip_claims;
CREATE POLICY "Physicians can delete their own draft OHIP claims"
  ON public.ohip_claims FOR DELETE
  TO authenticated USING (auth.uid() = physician_id AND status = 'draft');

DROP POLICY IF EXISTS "Physicians can view their own OHIP batches" ON public.ohip_claim_batches;
CREATE POLICY "Physicians can view their own OHIP batches"
  ON public.ohip_claim_batches FOR SELECT
  TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can create their own OHIP batches" ON public.ohip_claim_batches;
CREATE POLICY "Physicians can create their own OHIP batches"
  ON public.ohip_claim_batches FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can update their own OHIP batches" ON public.ohip_claim_batches;
CREATE POLICY "Physicians can update their own OHIP batches"
  ON public.ohip_claim_batches FOR UPDATE
  TO authenticated
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id);

-- Claims carry a health number, a birth date and a diagnosis: PHI, so both
-- tables opt into the hash-chained audit trail.
DROP TRIGGER IF EXISTS audit_ohip_claims_changes ON public.ohip_claims;
CREATE TRIGGER audit_ohip_claims_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.ohip_claims
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();

DROP TRIGGER IF EXISTS audit_ohip_claim_batches_changes ON public.ohip_claim_batches;
CREATE TRIGGER audit_ohip_claim_batches_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.ohip_claim_batches
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();

DROP TRIGGER IF EXISTS ohip_claims_updated_at ON public.ohip_claims;
CREATE TRIGGER ohip_claims_updated_at
  BEFORE UPDATE ON public.ohip_claims
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
