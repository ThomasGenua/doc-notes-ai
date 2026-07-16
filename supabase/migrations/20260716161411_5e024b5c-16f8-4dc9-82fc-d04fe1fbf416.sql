CREATE TABLE public.evidence_queries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  question text NOT NULL,
  answer text NOT NULL,
  citations jsonb NOT NULL DEFAULT '[]'::jsonb,
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, DELETE ON public.evidence_queries TO authenticated;
GRANT ALL ON public.evidence_queries TO service_role;

ALTER TABLE public.evidence_queries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users select own evidence queries"
  ON public.evidence_queries FOR SELECT
  USING (auth.uid() = user_id);

CREATE POLICY "Users insert own evidence queries"
  ON public.evidence_queries FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users delete own evidence queries"
  ON public.evidence_queries FOR DELETE
  USING (auth.uid() = user_id);

CREATE INDEX idx_evidence_queries_user_created
  ON public.evidence_queries (user_id, created_at DESC);
CREATE INDEX idx_evidence_queries_patient
  ON public.evidence_queries (patient_id) WHERE patient_id IS NOT NULL;