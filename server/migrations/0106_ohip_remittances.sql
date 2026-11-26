-- OHIP remittance reconciliation: what the ministry said about a batch.
--
-- A claim goes out as a v03 MC EDT file; the ministry answers days later with
-- a batch edit report and a remittance advice. Until now that answer had
-- nowhere to live, so "paid" and "rejected" were whatever a clinician typed.
--
-- These tables are additive. They never rewrite ohip_claims amounts and never
-- decide a claim's status: a line is evidence that arrived, and reconciliation
-- is a read over it. The fixed-width MC EDT layout is not implemented — the
-- importer today reads a labelled synthetic JSON document (see
-- docs/reference/ohip-remittance-format.md), so these shapes are deliberately
-- independent of a byte layout that has not been confirmed against a real
-- sample.
CREATE TABLE IF NOT EXISTS public.ohip_remittances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('ra', 'batch_edit')),
  -- SHA-256 of the imported bytes. Unique per physician so a re-import of the
  -- same file is a no-op instead of double-counting a month's money. Scoped to
  -- the physician, not global, so one practice's file hash cannot be probed by
  -- another and the same synthetic fixture stays importable in each practice.
  file_sha256 text NOT NULL CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  -- The filename the clinician imported, for the ledger. Never PHI by itself.
  file_name text NOT NULL DEFAULT '',
  received_at timestamptz NOT NULL DEFAULT now(),
  -- The billing period the report covers, YYYYMM.
  period text NOT NULL CHECK (period ~ '^[0-9]{4}(0[1-9]|1[0-2])$'),
  line_count integer NOT NULL CHECK (line_count >= 0),
  matched_count integer NOT NULL CHECK (matched_count >= 0),
  unmatched_count integer NOT NULL CHECK (unmatched_count >= 0),
  ambiguous_count integer NOT NULL CHECK (ambiguous_count >= 0),
  imported_by uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (physician_id, file_sha256),
  CHECK (matched_count + unmatched_count + ambiguous_count = line_count)
);

COMMENT ON TABLE public.ohip_remittances IS
  'One imported batch edit report or remittance advice. A re-import of the same bytes by the same physician is a no-op.';

CREATE TABLE IF NOT EXISTS public.ohip_remittance_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  remittance_id uuid NOT NULL REFERENCES public.ohip_remittances(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- Set only when exactly one claim matched. Null for unmatched and ambiguous
  -- lines: the import never assigns an ambiguous line to a guess.
  claim_id uuid REFERENCES public.ohip_claims(id) ON DELETE SET NULL,
  health_number text NOT NULL CHECK (health_number ~ '^[0-9]{10}$'),
  service_date date NOT NULL,
  fee_code text NOT NULL CHECK (fee_code ~ '^[A-Z][0-9]{3}[A-Z]$'),
  submitted_cents bigint NOT NULL DEFAULT 0 CHECK (submitted_cents >= 0),
  paid_cents bigint NOT NULL DEFAULT 0 CHECK (paid_cents >= 0),
  -- Negative when the ministry reduces the amount it pays.
  adjustment_cents bigint NOT NULL DEFAULT 0,
  rejection_code text,
  rejection_text text,
  match_status text NOT NULL CHECK (match_status IN ('matched', 'unmatched', 'ambiguous')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((match_status = 'matched') = (claim_id IS NOT NULL))
);

COMMENT ON TABLE public.ohip_remittance_lines IS
  'One money-shaped line from a remittance advice or batch edit report. matched means exactly one claim shared the identity the batch writer embeds; ambiguous lines keep claim_id null.';

CREATE INDEX IF NOT EXISTS idx_ohip_remittances_physician_period
  ON public.ohip_remittances (physician_id, period, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_ohip_remittance_lines_remittance
  ON public.ohip_remittance_lines (remittance_id);
CREATE INDEX IF NOT EXISTS idx_ohip_remittance_lines_physician_status
  ON public.ohip_remittance_lines (physician_id, match_status);
CREATE INDEX IF NOT EXISTS idx_ohip_remittance_lines_claim
  ON public.ohip_remittance_lines (claim_id);

ALTER TABLE public.ohip_remittances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ohip_remittance_lines ENABLE ROW LEVEL SECURITY;

-- Imports are written by /billing/ohip/remittances. Neither table is offered to
-- the generic /data surface: there is no update or delete rule, so a ledger of
-- what the ministry said cannot be edited away.
REVOKE ALL ON public.ohip_remittances FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.ohip_remittance_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.ohip_remittances TO authenticated;
GRANT SELECT, INSERT ON public.ohip_remittance_lines TO authenticated;
GRANT ALL ON public.ohip_remittances TO service_role;
GRANT ALL ON public.ohip_remittance_lines TO service_role;

DROP POLICY IF EXISTS "Physicians can view their own OHIP remittances" ON public.ohip_remittances;
CREATE POLICY "Physicians can view their own OHIP remittances"
  ON public.ohip_remittances FOR SELECT
  TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can import their own OHIP remittances" ON public.ohip_remittances;
CREATE POLICY "Physicians can import their own OHIP remittances"
  ON public.ohip_remittances FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = physician_id AND auth.uid() = imported_by);

DROP POLICY IF EXISTS "Physicians can view their own OHIP remittance lines" ON public.ohip_remittance_lines;
CREATE POLICY "Physicians can view their own OHIP remittance lines"
  ON public.ohip_remittance_lines FOR SELECT
  TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can import their own OHIP remittance lines" ON public.ohip_remittance_lines;
CREATE POLICY "Physicians can import their own OHIP remittance lines"
  ON public.ohip_remittance_lines FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = physician_id AND EXISTS (
    SELECT 1 FROM public.ohip_remittances r
     WHERE r.id = remittance_id AND r.physician_id = auth.uid()
  ));

-- Remittance lines carry a health number: PHI, so both tables opt into the
-- hash-chained audit trail.
DROP TRIGGER IF EXISTS audit_ohip_remittances_changes ON public.ohip_remittances;
CREATE TRIGGER audit_ohip_remittances_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.ohip_remittances
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();

DROP TRIGGER IF EXISTS audit_ohip_remittance_lines_changes ON public.ohip_remittance_lines;
CREATE TRIGGER audit_ohip_remittance_lines_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.ohip_remittance_lines
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();
