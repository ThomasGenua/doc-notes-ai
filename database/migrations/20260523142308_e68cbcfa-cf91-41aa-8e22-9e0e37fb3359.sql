CREATE TABLE public.ai_outputs (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL,
  function_name TEXT NOT NULL,
  model TEXT,
  patient_id UUID,
  input_hash TEXT,
  input_summary TEXT,
  output JSONB,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  total_tokens INTEGER,
  latency_ms INTEGER,
  status TEXT NOT NULL DEFAULT 'success',
  error_message TEXT,
  accepted BOOLEAN,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_ai_outputs_user ON public.ai_outputs(user_id, created_at DESC);
CREATE INDEX idx_ai_outputs_function ON public.ai_outputs(function_name, created_at DESC);
CREATE INDEX idx_ai_outputs_created ON public.ai_outputs(created_at DESC);

ALTER TABLE public.ai_outputs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users insert their own ai_outputs"
  ON public.ai_outputs FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users view their own ai_outputs"
  ON public.ai_outputs FOR SELECT
  USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Users update their own ai_outputs"
  ON public.ai_outputs FOR UPDATE
  USING (auth.uid() = user_id);