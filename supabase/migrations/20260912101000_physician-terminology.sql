CREATE TABLE public.physician_terminology (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  term text NOT NULL CHECK (length(term) BETWEEN 1 AND 80),
  preferred text NOT NULL CHECK (length(preferred) BETWEEN 1 AND 80),
  language text NOT NULL DEFAULT '*',
  enabled boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(physician_id,term,language)
);
CREATE TABLE public.physician_terminology_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id uuid NOT NULL REFERENCES public.physician_terminology(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  previous jsonb,
  resulting_version integer NOT NULL,
  action text NOT NULL CHECK (action IN ('save','undo')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(entry_id,resulting_version)
);
ALTER TABLE public.physician_terminology ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.physician_terminology_history ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE ON public.physician_terminology TO authenticated;
GRANT SELECT,INSERT ON public.physician_terminology_history TO authenticated;
CREATE POLICY own_terminology ON public.physician_terminology FOR ALL TO authenticated
  USING (physician_id=auth.uid()) WITH CHECK (physician_id=auth.uid());
CREATE POLICY own_terminology_history ON public.physician_terminology_history FOR ALL TO authenticated
  USING (physician_id=auth.uid()) WITH CHECK (physician_id=auth.uid());
