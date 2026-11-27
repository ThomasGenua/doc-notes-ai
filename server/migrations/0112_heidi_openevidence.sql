-- Heidi + OpenEvidence workflow extensions:
-- 1. Persistent multi-document visit drafts (private.visit_document_drafts)
--    so referrals, patient take-homes, work notes and GP letters survive
--    navigation, support optimistic concurrency and log audit events.
-- 2. Persistent multi-turn literature threads & Deep Evidence Briefs
--    (private.research_threads), patient-free and owner-only.
-- 3. Additional closed presentation-only documentation rules
--    (numbered-plan, concise-vitals-line).

CREATE TABLE private.visit_document_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  note_id uuid NOT NULL REFERENCES public.patient_notes(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('referral', 'patient_take_home', 'work_note', 'gp_letter', 'custom')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  request_prompt text NOT NULL CHECK (char_length(request_prompt) BETWEEN 1 AND 600),
  content text NOT NULL CHECK (char_length(content) <= 100000),
  language text CHECK (language IS NULL OR language ~ '^[a-z]{2,3}$'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  mutation_id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX visit_document_drafts_note_idx
  ON private.visit_document_drafts (physician_id, note_id, updated_at DESC);

ALTER TABLE private.visit_document_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.visit_document_drafts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON private.visit_document_drafts TO authenticated;
GRANT SELECT ON private.visit_document_drafts TO service_role;

CREATE POLICY own_visit_document_drafts ON private.visit_document_drafts
  FOR ALL TO authenticated
  USING (physician_id = auth.uid())
  WITH CHECK (
    physician_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.patient_notes n
      WHERE n.id = note_id
        AND n.patient_id = visit_document_drafts.patient_id
        AND n.physician_id = auth.uid()
    )
  );

CREATE TABLE private.research_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 180),
  mode text NOT NULL CHECK (mode IN ('cited_chat', 'deep_brief')),
  payload jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  mutation_id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX research_threads_owner_idx
  ON private.research_threads (physician_id, archived, updated_at DESC);

ALTER TABLE private.research_threads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.research_threads FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON private.research_threads TO authenticated;
GRANT SELECT ON private.research_threads TO service_role;

CREATE POLICY own_research_threads ON private.research_threads
  FOR ALL TO authenticated
  USING (physician_id = auth.uid())
  WITH CHECK (physician_id = auth.uid());

ALTER TABLE public.physician_documentation_observations
  DROP CONSTRAINT IF EXISTS physician_documentation_observations_rule_id_check;
ALTER TABLE public.physician_documentation_observations
  ADD CONSTRAINT physician_documentation_observations_rule_id_check
  CHECK (rule_id IN ('bullets', 'prose', 'expand-vitals', 'numbered-plan', 'concise-vitals-line'));

ALTER TABLE public.physician_documentation_preferences
  DROP CONSTRAINT IF EXISTS physician_documentation_preferences_rule_id_check;
ALTER TABLE public.physician_documentation_preferences
  ADD CONSTRAINT physician_documentation_preferences_rule_id_check
  CHECK (rule_id IN ('bullets', 'prose', 'expand-vitals', 'numbered-plan', 'concise-vitals-line'));
