-- Presentation rules only. No note text, patient names, arbitrary wording or
-- template headings are retained here. A hashed note identity deduplicates
-- observations so repeated saves of one encounter do not manufacture a pattern.
CREATE TABLE public.physician_documentation_observations (
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  scope_key text NOT NULL CHECK (scope_key ~ '^[a-f0-9]{64}$'),
  language text NOT NULL CHECK (language ~ '^[a-z]{2,3}$' OR language = '*'),
  rule_id text NOT NULL CHECK (rule_id IN ('bullets', 'prose', 'expand-vitals')),
  encounter_key text NOT NULL CHECK (encounter_key ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (rule_id <> 'expand-vitals' OR language = 'en'),
  PRIMARY KEY (physician_id, scope_key, language, rule_id, encounter_key)
);
CREATE TABLE public.physician_documentation_preferences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  scope_key text NOT NULL CHECK (scope_key ~ '^[a-f0-9]{64}$'),
  language text NOT NULL CHECK (language ~ '^[a-z]{2,3}$' OR language = '*'),
  rule_id text NOT NULL CHECK (rule_id IN ('bullets', 'prose', 'expand-vitals')),
  enabled boolean NOT NULL DEFAULT true,
  previous_enabled boolean,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  mutation_id uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (physician_id, scope_key, language, rule_id),
  CHECK (rule_id <> 'expand-vitals' OR language = 'en')
);
-- Conflicting format preferences cannot both be active for the same structure.
CREATE UNIQUE INDEX documentation_one_format ON public.physician_documentation_preferences
  (physician_id, scope_key, language) WHERE enabled AND rule_id IN ('bullets', 'prose');
ALTER TABLE public.physician_documentation_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.physician_documentation_preferences ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_documentation_observations ON public.physician_documentation_observations
  FOR ALL TO authenticated USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());
CREATE POLICY own_documentation_preferences ON public.physician_documentation_preferences
  FOR ALL TO authenticated USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());
GRANT SELECT, INSERT, DELETE ON public.physician_documentation_observations TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.physician_documentation_preferences TO authenticated, service_role;
