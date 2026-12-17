-- Personal reading lists contain public citation metadata, never chart links.
CREATE TABLE private.research_collections (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 2 AND 100),
  entries jsonb NOT NULL CHECK (jsonb_typeof(entries)='array' AND jsonb_array_length(entries) BETWEEN 1 AND 100),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  mutation_id uuid NOT NULL,
  request_hash text NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX research_collections_owner ON private.research_collections (physician_id,updated_at DESC);
ALTER TABLE private.research_collections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.research_collections FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON private.research_collections TO authenticated;
CREATE POLICY own_research_collections ON private.research_collections
  FOR ALL TO authenticated USING (physician_id=auth.uid()) WITH CHECK (physician_id=auth.uid());
