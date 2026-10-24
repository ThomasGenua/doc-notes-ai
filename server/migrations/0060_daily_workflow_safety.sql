-- Saving wording must not silently apply or discard a proposed disposition.
ALTER TABLE public.portal_conversation_work ADD COLUMN draft_state text CHECK(draft_state IN ('needs_action','waiting_patient','resolved'));
ALTER TABLE public.portal_conversation_work ADD COLUMN draft_outcome text CHECK(length(draft_outcome)<=2000);
CREATE TABLE public.document_sorting_positions (
  physician_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  intake_id uuid REFERENCES public.document_intakes(id) ON DELETE SET NULL,
  queue_state text NOT NULL CHECK(queue_state IN ('held','filed','dismissed')),
  cursor_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.document_sorting_positions ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_position ON public.document_sorting_positions TO authenticated
  USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid());
REVOKE ALL ON public.document_sorting_positions FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.document_sorting_positions TO authenticated,service_role;

-- These predicates also run inside a SECURITY DEFINER handoff check. Explicit
-- quarantine checks are necessary even when the enclosing caller bypasses RLS.
CREATE OR REPLACE FUNCTION public.clinic_document_source_stamp(document uuid) RETURNS text
LANGUAGE sql STABLE SET search_path=public AS $$
  SELECT encode(sha256(convert_to(jsonb_build_object('document',to_jsonb(d),'review',to_jsonb(r))::text,'UTF8')),'hex')
  FROM public.patient_documents d JOIN public.document_text_reviews r ON r.document_id=d.id AND r.patient_id=d.patient_id AND r.physician_id=d.physician_id
  WHERE d.id=document AND d.withdrawn_at IS NULL AND r.state='approved' AND r.source_path=d.file_path;
$$;
CREATE OR REPLACE FUNCTION public.clinic_result_source_stamp(result uuid) RETURNS text
LANGUAGE sql STABLE SET search_path=public AS $$
  SELECT CASE
    WHEN r.source_kind='lab' AND l.id IS NOT NULL THEN r.version::text||':'||encode(sha256(convert_to(to_jsonb(l)::text,'UTF8')),'hex')
    WHEN r.source_kind='document' AND d.id IS NOT NULL AND d.withdrawn_at IS NULL AND v.state='approved' AND v.source_path=d.file_path
      THEN r.version::text||':'||encode(sha256(convert_to(jsonb_build_object('document',to_jsonb(d),'review',to_jsonb(v))::text,'UTF8')),'hex')
    ELSE NULL END
  FROM public.result_followthrough r
  LEFT JOIN public.lab_results l ON r.source_kind='lab' AND l.id=r.source_id AND l.patient_id=r.patient_id AND l.physician_id=r.physician_id
  LEFT JOIN public.patient_documents d ON r.source_kind='document' AND d.id=r.source_id AND d.patient_id=r.patient_id AND d.physician_id=r.physician_id
  LEFT JOIN public.document_text_reviews v ON v.document_id=d.id AND v.patient_id=d.patient_id AND v.physician_id=d.physician_id
  WHERE r.id=result;
$$;
