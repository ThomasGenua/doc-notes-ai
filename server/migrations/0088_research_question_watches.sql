-- Private workflow tables; never expose them through /data, realtime or practice sharing.
CREATE TABLE private.research_watches (
  question_id uuid PRIMARY KEY REFERENCES public.practice_work_configs(id) ON DELETE CASCADE,
  generation uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  query text NOT NULL CHECK (length(query) BETWEEN 5 AND 1200),
  start_day date NOT NULL DEFAULT ((now() AT TIME ZONE 'UTC')::date),
  scan_day date NOT NULL DEFAULT ((now() AT TIME ZONE 'UTC')::date),
  stream text NOT NULL DEFAULT 'new' CHECK (stream IN ('new','notice')),
  page_offset integer NOT NULL DEFAULT 0 CHECK(page_offset BETWEEN 0 AND 100),
  due_at timestamptz NOT NULL DEFAULT now(), checked_through date,
  state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','retrying','too_broad')),
  CHECK(scan_day >= start_day)
);
CREATE INDEX research_watches_due ON private.research_watches(due_at) WHERE state <> 'too_broad';
CREATE INDEX research_watches_owner ON private.research_watches(physician_id);
CREATE TABLE private.research_watch_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  generation uuid NOT NULL REFERENCES private.research_watches(generation) ON DELETE CASCADE,
  pmid text NOT NULL CHECK(pmid ~ '^[1-9][0-9]{0,8}$'),
  kind text NOT NULL CHECK(kind IN ('new','notice')),
  fingerprint text NOT NULL, title text NOT NULL, notices text[] NOT NULL,
  detected_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz,
  UNIQUE(generation,pmid,kind,fingerprint)
);
ALTER TABLE private.research_watches ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.research_watch_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.research_watches,private.research_watch_events FROM PUBLIC,anon,authenticated;
GRANT SELECT,DELETE ON private.research_watches TO authenticated;
GRANT INSERT(question_id,physician_id,query) ON private.research_watches TO authenticated;
GRANT SELECT,UPDATE(read_at) ON private.research_watch_events TO authenticated;
CREATE POLICY own_research_watch ON private.research_watches TO authenticated
 USING(physician_id=auth.uid())
 WITH CHECK(physician_id=auth.uid() AND EXISTS(SELECT 1 FROM public.practice_work_configs q
   WHERE q.id=question_id AND q.physician_id=auth.uid() AND q.kind='research-question' AND q.content->>'archived'='false'));
CREATE POLICY own_research_updates ON private.research_watch_events TO authenticated
 USING(EXISTS(SELECT 1 FROM private.research_watches w WHERE w.generation=research_watch_events.generation AND w.physician_id=auth.uid()));
-- Archive, including an archive outside the UI, revokes consent. Restoring never resubscribes.
CREATE FUNCTION private.stop_archived_research_watch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM private.research_watches WHERE question_id=NEW.id;
  RETURN NEW;
END $$;
CREATE TRIGGER stop_archived_research_watch AFTER UPDATE OF content ON public.practice_work_configs
 FOR EACH ROW WHEN(NEW.kind='research-question' AND NEW.content->>'archived'='true')
 EXECUTE FUNCTION private.stop_archived_research_watch();
