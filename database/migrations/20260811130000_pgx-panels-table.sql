-- Pharmacogenomic panels move out of the browser and into the database.
--
-- These were kept in localStorage under the key 'ehr_pgx_panels_v1' by
-- src/utils/pgxRules.ts. Two separate problems, either of which on its own
-- would justify this migration.
--
-- First, what was being stored. A PGx panel is a genetic test result — CYP2C19
-- and CYP2D6 metabolizer status, DPYD, HLA-B*5701. Genetic information is
-- among the most sensitive categories of health information there is, it is
-- immutable, and it implicates blood relatives who never consented to
-- anything. Holding it unencrypted in a browser profile, outside RLS, outside
-- the audit_phi_change trigger, and surviving sign-out on whatever shared
-- workstation the clinician happened to use, is not a defensible place for it.
-- It also meant the panel was invisible from any other machine and gone on a
-- cache clear, so it failed as a record as well as failing as a safeguard.
--
-- Second, and more urgent clinically: panels were matched to patients by
-- FREE-TEXT NAME. findPanelForPatient() lowercased and compared the typed
-- name, and PgxAlertPanel drives prescribing warnings off the result. Two
-- patients whose names normalise alike would share genotype-driven alerts —
-- so one patient's DPYD Poor Metabolizer status could suppress or raise a
-- fluorouracil warning on a different patient's prescription. A foreign key to
-- patients(id) removes that class of error entirely.

CREATE TABLE IF NOT EXISTS public.pgx_panels (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id uuid REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
    physician_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    -- Which laboratory issued the report, and when they reported it. Both are
    -- free text/date rather than a lookup: PGx labs vary by province and this
    -- is transcription from a paper or PDF report, not an interfaced result.
    lab text,
    reported_at date,
    -- [{ gene, phenotype, diplotype? }]. Kept as jsonb to match the shape
    -- pgxRules.ts already produces and interprets against the CPIC rule table,
    -- which stays in application code — it is published guidance, not data.
    results jsonb NOT NULL DEFAULT '[]'::jsonb,
    notes text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.pgx_panels IS
  'Pharmacogenomic test results transcribed from a lab report. Feeds prescribing alerts via the CPIC rules in src/utils/pgxRules.ts.';

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pgx_panels TO authenticated;
GRANT ALL ON public.pgx_panels TO service_role;

ALTER TABLE public.pgx_panels ENABLE ROW LEVEL SECURITY;

-- Same custodian model as every other clinical table here: the physician who
-- owns the record is the only one who reads it. Not extended to the patient
-- portal. Returning a raw genotype to a patient through a portal screen is a
-- counselling decision, not a display decision, and nothing here is set up to
-- support that conversation.
DROP POLICY IF EXISTS "Physicians can view their own pgx panels" ON public.pgx_panels;
CREATE POLICY "Physicians can view their own pgx panels"
    ON public.pgx_panels FOR SELECT
    TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can insert their own pgx panels" ON public.pgx_panels;
CREATE POLICY "Physicians can insert their own pgx panels"
    ON public.pgx_panels FOR INSERT
    TO authenticated WITH CHECK (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can update their own pgx panels" ON public.pgx_panels;
CREATE POLICY "Physicians can update their own pgx panels"
    ON public.pgx_panels FOR UPDATE
    TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can delete their own pgx panels" ON public.pgx_panels;
CREATE POLICY "Physicians can delete their own pgx panels"
    ON public.pgx_panels FOR DELETE
    TO authenticated USING (auth.uid() = physician_id);

-- The alert panel looks up by patient on every prescription written, so this
-- is the access path that matters.
CREATE INDEX IF NOT EXISTS idx_pgx_panels_patient
  ON public.pgx_panels (patient_id, reported_at DESC);

-- updated_at maintenance, matching the other tables that carry the column.
DROP TRIGGER IF EXISTS update_pgx_panels_updated_at ON public.pgx_panels;
CREATE TRIGGER update_pgx_panels_updated_at
  BEFORE UPDATE ON public.pgx_panels
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Audit coverage. 20260728190000 attached audit_phi_change() to fourteen PHI
-- tables by name; a table added afterwards has to opt in explicitly or it is
-- silently uncovered. Genetic results are precisely what a college or a
-- privacy commissioner would expect an access record for.
DROP TRIGGER IF EXISTS audit_pgx_panels_changes ON public.pgx_panels;
CREATE TRIGGER audit_pgx_panels_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.pgx_panels
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();
