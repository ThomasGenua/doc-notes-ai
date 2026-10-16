-- Reviewed document tasks participate in the existing stale-source and handoff guards.
CREATE FUNCTION public.clinic_document_source_stamp(document uuid) RETURNS text
LANGUAGE sql STABLE SET search_path=public AS $$
  SELECT encode(sha256(convert_to(jsonb_build_object('document',to_jsonb(d),'review',to_jsonb(r))::text,'UTF8')),'hex')
  FROM public.patient_documents d JOIN public.document_text_reviews r ON r.document_id=d.id AND r.patient_id=d.patient_id AND r.physician_id=d.physician_id
  WHERE d.id=document AND r.state='approved' AND r.source_path=d.file_path;
$$;
REVOKE ALL ON FUNCTION public.clinic_document_source_stamp(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.clinic_document_source_stamp(uuid) TO authenticated,service_role;
ALTER TABLE public.document_action_receipts ADD COLUMN source_stamp text NOT NULL DEFAULT '';
ALTER TABLE public.document_action_receipts DROP CONSTRAINT document_action_receipts_task_id_fkey;
-- The existing retention guard permits this cascade only during an authorized
-- destructive purge. Ordinary clinical work withdraws tasks instead of deleting them.
-- SET NULL would run an UPDATE guard without a clinician during account purge.
ALTER TABLE public.document_action_receipts ADD CONSTRAINT document_action_receipts_task_id_fkey FOREIGN KEY(task_id) REFERENCES public.tasks(id) ON DELETE CASCADE;
-- Existing receipts with no stamp remain stale, never silently certified.
CREATE OR REPLACE FUNCTION public.clinic_link_current(task uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT NOT EXISTS(SELECT 1 FROM public.clinic_action_links l WHERE l.task_id=task AND NOT (
    (l.source_kind='result' AND EXISTS(SELECT 1 FROM public.result_followthrough r WHERE r.id=l.source_id AND r.patient_id=l.patient_id AND r.physician_id=l.physician_id AND public.clinic_result_source_stamp(r.id)=l.source_stamp)) OR
    (l.source_kind='referral' AND EXISTS(SELECT 1 FROM public.referrals r WHERE r.id=l.source_id AND r.patient_id=l.patient_id AND r.physician_id=l.physician_id AND r.updated_at::text=l.source_stamp))
  )) AND NOT EXISTS(SELECT 1 FROM public.document_action_receipts r WHERE r.task_id=task
    AND r.source_stamp IS DISTINCT FROM public.clinic_document_source_stamp(r.document_id));
$$;
