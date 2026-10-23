-- Recovery must never make a historical withdrawn copy visible again.
CREATE FUNCTION public.workbench_payload_available(payload jsonb, patient uuid, owner_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.patients WHERE id=patient AND physician_id=owner_id AND archived_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(payload->'sources') s
 WHERE public.care_source_stamp(s->>'kind',(s->>'id')::uuid) IS NULL
 OR NOT public.workbench_source_owned(s->>'kind',(s->>'id')::uuid,patient,owner_id))
 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(payload->'library') s LEFT JOIN public.workbench_library l ON l.id=(s->>'id')::uuid
 WHERE l.id IS NULL OR l.withdrawn OR NOT l.approved OR l.content->>'reviewBy'<public.clinic_today()::text OR l.hash<>s->>'hash'
 OR (l.physician_id<>owner_id AND NOT (public.workbench_provider(l.practice_id,owner_id) AND public.workbench_provider(l.practice_id,l.physician_id))))
$$;
REVOKE ALL ON FUNCTION public.workbench_payload_available(jsonb,uuid,uuid) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.workbench_available(workbench uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.clinical_workbenches w WHERE w.id=workbench AND public.workbench_payload_available(w.payload,w.patient_id,w.physician_id))
$$;
CREATE FUNCTION public.workbench_version_available(workbench uuid, revision integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.workbench_versions v WHERE v.workbench_id=workbench AND v.version=revision
 AND public.workbench_payload_available(v.snapshot->'payload',v.patient_id,v.physician_id))
$$;
REVOKE ALL ON FUNCTION public.workbench_version_available(uuid,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.workbench_version_available(uuid,integer) TO authenticated,service_role;
CREATE OR REPLACE FUNCTION public.workbench_consult_access(consult uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.workbench_consults c JOIN public.clinical_workbenches w ON w.id=c.workbench_id
 WHERE c.id=consult AND public.workbench_available(w.id) AND public.workbench_version_available(w.id,c.workbench_version)
 AND (c.physician_id=auth.uid() OR (c.recipient_id=auth.uid() AND NOT c.revoked AND c.expires_at>now() AND w.version=c.workbench_version
 AND public.workbench_provider(c.practice_id,c.recipient_id) AND public.workbench_provider(c.practice_id,c.physician_id)
 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(w.source_stamps) s WHERE s->>'stamp' IS DISTINCT FROM public.care_source_stamp(s->>'kind',(s->>'id')::uuid)))))
$$;
