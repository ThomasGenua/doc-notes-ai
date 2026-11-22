-- Opt-in links between a particular clinic playbook version and a public PMID. No patient association.
CREATE TABLE private.protocol_source_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  protocol_id uuid NOT NULL REFERENCES public.workbench_library(id) ON DELETE CASCADE,
  pmid text NOT NULL CHECK(pmid ~ '^[1-9][0-9]{0,8}$'),
  baseline jsonb NOT NULL, latest jsonb NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now(), due_at timestamptz NOT NULL DEFAULT now()+interval '1 day',
  retrying boolean NOT NULL DEFAULT false, UNIQUE(protocol_id,pmid)
);
CREATE INDEX protocol_sources_due ON private.protocol_source_links(due_at,id);
CREATE TABLE private.protocol_review_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  protocol_id uuid NOT NULL REFERENCES public.workbench_library(id) ON DELETE CASCADE,
  changes jsonb NOT NULL, revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz
);
CREATE UNIQUE INDEX protocol_one_open_task ON private.protocol_review_tasks(protocol_id) WHERE reviewed_at IS NULL;
CREATE INDEX protocol_review_history ON private.protocol_review_tasks(protocol_id,created_at);
ALTER TABLE private.protocol_source_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.protocol_review_tasks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.protocol_source_links,private.protocol_review_tasks FROM PUBLIC,anon,authenticated;
GRANT SELECT, DELETE ON private.protocol_source_links TO authenticated;
GRANT INSERT(protocol_id,pmid,baseline,latest) ON private.protocol_source_links TO authenticated;
GRANT SELECT, UPDATE(reviewed_at) ON private.protocol_review_tasks TO authenticated;
CREATE POLICY protocol_owner_links ON private.protocol_source_links TO authenticated
 USING(EXISTS(SELECT 1 FROM public.workbench_library l WHERE l.id=protocol_id AND l.kind='playbook'
   AND l.physician_id=auth.uid() AND public.workbench_provider(l.practice_id,auth.uid())))
 WITH CHECK(EXISTS(SELECT 1 FROM public.workbench_library l WHERE l.id=protocol_id AND l.kind='playbook'
   AND l.physician_id=auth.uid() AND public.workbench_provider(l.practice_id,auth.uid())
   AND l.approved AND NOT l.withdrawn AND l.content->>'reviewBy'>=public.clinic_today()::text));
CREATE POLICY protocol_owner_tasks ON private.protocol_review_tasks TO authenticated
 USING(EXISTS(SELECT 1 FROM public.workbench_library l WHERE l.id=protocol_id AND l.kind='playbook'
   AND l.physician_id=auth.uid() AND public.workbench_provider(l.practice_id,auth.uid())));
