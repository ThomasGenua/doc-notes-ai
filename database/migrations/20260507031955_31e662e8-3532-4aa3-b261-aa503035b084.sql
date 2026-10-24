ALTER TABLE public.portal_messages
  ADD COLUMN IF NOT EXISTS category TEXT,
  ADD COLUMN IF NOT EXISTS urgency TEXT,
  ADD COLUMN IF NOT EXISTS suggested_reply TEXT,
  ADD COLUMN IF NOT EXISTS triaged_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_portal_messages_urgency ON public.portal_messages(urgency);
CREATE INDEX IF NOT EXISTS idx_portal_messages_category ON public.portal_messages(category);

CREATE TABLE IF NOT EXISTS public.appointment_briefs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id UUID NOT NULL UNIQUE,
  patient_id UUID NOT NULL,
  physician_id UUID NOT NULL,
  brief TEXT NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.appointment_briefs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians view their briefs"
  ON public.appointment_briefs FOR SELECT
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians insert their briefs"
  ON public.appointment_briefs FOR INSERT
  WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians update their briefs"
  ON public.appointment_briefs FOR UPDATE
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians delete their briefs"
  ON public.appointment_briefs FOR DELETE
  USING (auth.uid() = physician_id);