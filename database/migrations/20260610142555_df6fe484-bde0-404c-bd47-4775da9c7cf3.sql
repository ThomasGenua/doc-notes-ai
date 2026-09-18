
-- claim_scrub_results
CREATE TABLE public.claim_scrub_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL,
  claim_id uuid NOT NULL,
  passed boolean NOT NULL,
  severity text NOT NULL DEFAULT 'error',
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  scrubbed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.claim_scrub_results TO authenticated;
GRANT ALL ON public.claim_scrub_results TO service_role;
ALTER TABLE public.claim_scrub_results ENABLE ROW LEVEL SECURITY;
CREATE POLICY "physicians manage own scrub results" ON public.claim_scrub_results
  FOR ALL TO authenticated
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id);
CREATE INDEX idx_scrub_results_claim ON public.claim_scrub_results(claim_id);
CREATE INDEX idx_scrub_results_physician_date ON public.claim_scrub_results(physician_id, scrubbed_at DESC);

-- era_batches
CREATE TABLE public.era_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL,
  file_name text,
  payer_name text,
  trace_number text,
  payment_date date,
  payment_amount numeric NOT NULL DEFAULT 0,
  claims_total int NOT NULL DEFAULT 0,
  claims_matched int NOT NULL DEFAULT 0,
  claims_posted int NOT NULL DEFAULT 0,
  raw_summary jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.era_batches TO authenticated;
GRANT ALL ON public.era_batches TO service_role;
ALTER TABLE public.era_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY "physicians manage own era batches" ON public.era_batches
  FOR ALL TO authenticated
  USING (auth.uid() = physician_id)
  WITH CHECK (auth.uid() = physician_id);
CREATE INDEX idx_era_batches_physician_date ON public.era_batches(physician_id, created_at DESC);

-- claims additions
ALTER TABLE public.claims
  ADD COLUMN IF NOT EXISTS suggested_action text,
  ADD COLUMN IF NOT EXISTS scrub_passed boolean;
