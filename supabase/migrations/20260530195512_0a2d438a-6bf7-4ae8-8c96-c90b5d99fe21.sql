
ALTER TABLE public.order_sets
  ADD COLUMN IF NOT EXISTS auto_fire boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS trigger_icd_codes text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS trigger_keywords text[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_order_sets_trigger_icd_codes
  ON public.order_sets USING GIN (trigger_icd_codes);

CREATE TABLE IF NOT EXISTS public.order_set_fires (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL,
  patient_id uuid,
  patient_name text NOT NULL,
  order_set_id uuid NOT NULL,
  problem_id uuid,
  trigger_reason text,
  status text NOT NULL DEFAULT 'suggested',
  applied_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.order_set_fires TO authenticated;
GRANT ALL ON public.order_set_fires TO service_role;

ALTER TABLE public.order_set_fires ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians view their own order set fires"
  ON public.order_set_fires FOR SELECT TO authenticated
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians insert their own order set fires"
  ON public.order_set_fires FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians update their own order set fires"
  ON public.order_set_fires FOR UPDATE TO authenticated
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians delete their own order set fires"
  ON public.order_set_fires FOR DELETE TO authenticated
  USING (auth.uid() = physician_id);

CREATE INDEX IF NOT EXISTS idx_order_set_fires_lookup
  ON public.order_set_fires (physician_id, patient_id, order_set_id, created_at DESC);
