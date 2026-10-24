
CREATE TABLE public.order_sets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  diagnosis TEXT,
  icd_code TEXT,
  orders JSONB NOT NULL DEFAULT '[]',
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.order_sets ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own order sets"
  ON public.order_sets FOR SELECT
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own order sets"
  ON public.order_sets FOR INSERT
  WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own order sets"
  ON public.order_sets FOR UPDATE
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own order sets"
  ON public.order_sets FOR DELETE
  USING (auth.uid() = physician_id);
