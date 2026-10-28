-- Reuse the owned, versioned care workspace. No automatic chart changes.
ALTER TABLE public.care_cases DROP CONSTRAINT care_cases_kind_check;
ALTER TABLE public.care_cases ADD CONSTRAINT care_cases_kind_check CHECK(kind IN ('discharge','renewal','condition','referral','decision','consultation','discrepancy','response'));

CREATE OR REPLACE FUNCTION public.care_source_stamp(kind text, source_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE
 WHEN kind='document' THEN public.clinic_document_source_stamp(source_id)
 WHEN kind='note' THEN (SELECT encode(sha256(convert_to(jsonb_build_object('note',to_jsonb(n),'addenda',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.note_addenda a WHERE a.note_id=n.id))::text,'UTF8')),'hex') FROM public.patient_notes n WHERE n.id=source_id AND (n.signed_at IS NOT NULL OR n.status='approved'))
 WHEN kind='lab' THEN (SELECT encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') FROM public.lab_results r WHERE r.id=source_id)
 WHEN kind='prescription' THEN (SELECT encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') FROM public.prescriptions r WHERE r.id=source_id)
 WHEN kind='referral' THEN (SELECT encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') FROM public.referrals r WHERE r.id=source_id)
 WHEN kind='checkin' THEN (SELECT encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') FROM public.practice_work_items r WHERE r.id=source_id AND r.kind IN ('checkin','recall') AND r.state IN ('reviewed','closed') AND r.response IS NOT NULL)
 ELSE NULL END
$$;
-- Withhold copied case/history text if a selected record is no longer on this
-- owned chart. Source changes remain visible as stale; absence is not success.
CREATE OR REPLACE FUNCTION public.care_case_withdrawn(case_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.care_cases c,jsonb_array_elements(c.payload->'sources') s WHERE c.id=case_id AND NOT CASE s->>'kind'
 WHEN 'document' THEN EXISTS(SELECT 1 FROM public.patient_documents d JOIN public.document_text_reviews r ON r.document_id=d.id AND r.patient_id=d.patient_id AND r.physician_id=d.physician_id WHERE d.id::text=s->>'id' AND d.patient_id=c.patient_id AND d.physician_id=c.physician_id AND d.withdrawn_at IS NULL AND r.state='approved')
 WHEN 'note' THEN EXISTS(SELECT 1 FROM public.patient_notes n WHERE n.id::text=s->>'id' AND n.patient_id=c.patient_id AND n.physician_id=c.physician_id AND (n.signed_at IS NOT NULL OR n.status='approved'))
 WHEN 'lab' THEN EXISTS(SELECT 1 FROM public.lab_results r WHERE r.id::text=s->>'id' AND r.patient_id=c.patient_id AND r.physician_id=c.physician_id)
 WHEN 'prescription' THEN EXISTS(SELECT 1 FROM public.prescriptions r WHERE r.id::text=s->>'id' AND r.patient_id=c.patient_id AND r.physician_id=c.physician_id)
 WHEN 'referral' THEN EXISTS(SELECT 1 FROM public.referrals r WHERE r.id::text=s->>'id' AND r.patient_id=c.patient_id AND r.physician_id=c.physician_id)
 WHEN 'checkin' THEN EXISTS(SELECT 1 FROM public.practice_work_items r WHERE r.id::text=s->>'id' AND r.patient_id=c.patient_id AND r.physician_id=c.physician_id AND r.kind IN ('checkin','recall') AND r.state IN ('reviewed','closed') AND r.response IS NOT NULL)
 ELSE false END);
$$;
