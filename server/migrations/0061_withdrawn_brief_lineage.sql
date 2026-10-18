-- A cached brief can quote a derived task or patient reply without quoting the
-- originating document. Ordinary message RLS hides those replies after correction;
-- the boolean-only predicate must still inspect their retained lineage.
CREATE FUNCTION public.clinic_brief_uses_withdrawn_source(brief_sources jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT EXISTS(
    SELECT 1 FROM public.document_filing_corrections c WHERE c.physician_id=auth.uid() AND (
      brief_sources @> jsonb_build_array(jsonb_build_object('id',c.document_id,'type','imported-document'))
      OR EXISTS(SELECT 1 FROM public.document_action_receipts a WHERE a.document_id=c.document_id
        AND brief_sources @> jsonb_build_array(jsonb_build_object('id',a.task_id,'type','task')))
      OR EXISTS(SELECT 1 FROM public.document_action_reviews r
        JOIN public.document_message_releases d ON d.review_id=r.id
        JOIN public.portal_messages m ON m.thread_root_id=d.message_id
        WHERE r.document_id=c.document_id
          AND brief_sources @> jsonb_build_array(jsonb_build_object('id',m.id,'type','patient-message')))
    )
  );
$$;
REVOKE ALL ON FUNCTION public.clinic_brief_uses_withdrawn_source(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.clinic_brief_uses_withdrawn_source(jsonb) TO authenticated,service_role;
