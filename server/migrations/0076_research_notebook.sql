-- Patient-free, owner-only saved questions and learning reflections reuse the
-- existing workflow-only/RLS-protected store and account-deletion cascade.
ALTER TABLE public.practice_work_configs DROP CONSTRAINT practice_work_configs_kind_check;
ALTER TABLE public.practice_work_configs ADD CONSTRAINT practice_work_configs_kind_check
 CHECK(kind IN ('specialty','emr','pdf','pilot','research-question','research-learning'));

CREATE FUNCTION public.guard_research_notebook() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.kind NOT IN ('research-question','research-learning') AND NEW.kind NOT IN ('research-question','research-learning') THEN RETURN NEW; END IF;
 IF (to_jsonb(NEW)-ARRAY['content','version','request_hash','mutation_id','updated_at']) IS DISTINCT FROM
    (to_jsonb(OLD)-ARRAY['content','version','request_hash','mutation_id','updated_at']) OR
    (NEW.content-'archived') IS DISTINCT FROM (OLD.content-'archived') THEN
   RAISE EXCEPTION 'saved research entries are immutable; save a separate entry' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_research_notebook BEFORE UPDATE ON public.practice_work_configs
 FOR EACH ROW EXECUTE FUNCTION public.guard_research_notebook();
