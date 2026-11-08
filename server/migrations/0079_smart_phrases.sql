-- A doctor's own note shortcuts (".htn" -> saved text). Patient-free and
-- owner-only. The starter phrases ship in src/lib/smartPhrases.ts and are not
-- stored; a row here with the same shortcut replaces the starter for that doctor.
CREATE TABLE public.smart_phrases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL,
  trigger text NOT NULL CHECK (trigger ~ '^\.[a-z0-9][a-z0-9_-]{0,23}$'),
  expansion text NOT NULL CHECK (length(btrim(expansion)) > 0 AND length(expansion) <= 8000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (physician_id, trigger)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.smart_phrases TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.smart_phrases TO service_role;

ALTER TABLE public.smart_phrases ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_smart_phrases ON public.smart_phrases TO authenticated
  USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());

CREATE TRIGGER update_smart_phrases_updated_at BEFORE UPDATE ON public.smart_phrases
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
