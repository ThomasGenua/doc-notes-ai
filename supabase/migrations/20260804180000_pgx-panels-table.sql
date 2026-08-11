-- Move pharmacogenomic panels out of the browser.
--
-- These were held in localStorage under `ehr_pgx_panels_v1`, which meant a
-- patient's genetic results existed in exactly one browser, produced no audit
-- rows, were outside RLS, were lost whenever the cache was cleared, and were
-- readable from the developer console by anyone with access to the machine.
-- Genetic findings are among the most sensitive categories a chart holds, and
-- of the eight stores still in that state this is the one that should not have
-- stayed there.
--
-- Nothing else about the feature changes: the CPIC rules and the alerting in
-- the prescribing workflow are unaffected. This gives the data a home where
-- the audit triggers and RLS policies below already apply.
CREATE TABLE IF NOT EXISTS public.pgx_panels (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL,
  -- Nullable because the browser version matched panels to patients by name
  -- alone. Rows imported from it have no id to attach; new panels can.
  patient_id   uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  patient_name text NOT NULL,
  lab          text NOT NULL,
  reported_at  timestamptz NOT NULL DEFAULT now(),
  -- [{ gene, diplotype, phenotype }]. Kept as jsonb rather than a child table:
  -- results are read and written as a whole panel and are never queried by
  -- gene, so a second table would add joins without buying anything.
  results      jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.pgx_panels ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own pgx panels"
  ON public.pgx_panels FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can insert their own pgx panels"
  ON public.pgx_panels FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE POLICY "Physicians can update their own pgx panels"
  ON public.pgx_panels FOR UPDATE USING (auth.uid() = physician_id);
CREATE POLICY "Physicians can delete their own pgx panels"
  ON public.pgx_panels FOR DELETE USING (auth.uid() = physician_id);

-- The prescribing alert looks a patient's panel up on every medication entry.
CREATE INDEX IF NOT EXISTS idx_pgx_panels_physician_patient
  ON public.pgx_panels (physician_id, patient_name);

CREATE TRIGGER update_pgx_panels_updated_at
  BEFORE UPDATE ON public.pgx_panels
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Same audit coverage as every other PHI table. Attached explicitly rather
-- than by re-running the loop in 20260728190000, so the list there stays the
-- record of what that migration did.
DROP TRIGGER IF EXISTS audit_pgx_panels_changes ON public.pgx_panels;
CREATE TRIGGER audit_pgx_panels_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.pgx_panels
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();
