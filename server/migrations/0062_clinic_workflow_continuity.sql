ALTER TABLE public.portal_conversation_work ADD COLUMN follow_up_on date;
ALTER TABLE public.portal_conversation_work ADD COLUMN draft_follow_up_on date;
CREATE INDEX conversation_follow_up ON public.portal_conversation_work(physician_id,follow_up_on);

CREATE TABLE public.filing_resolution_work (
  id uuid PRIMARY KEY REFERENCES public.document_filing_corrections(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','resolved')),
  due_on date, notes text NOT NULL DEFAULT '' CHECK(length(notes)<=3000),
  checks jsonb NOT NULL DEFAULT '{}', version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.result_response_drafts (
  id uuid PRIMARY KEY REFERENCES public.result_followthrough(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  source_hash text NOT NULL, body text NOT NULL CHECK(length(body)<=3000),
  version integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now()
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['filing_resolution_work','result_response_drafts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY own_workflow ON public.%I TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid())',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
    EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO authenticated,service_role',t);
    EXECUTE format('CREATE TRIGGER guard_connected_workflow BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_connected_workflow()',t);
    EXECUTE format('CREATE TRIGGER guard_daily_work_version BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_daily_work_version()',t);
  END LOOP;
END $$;
