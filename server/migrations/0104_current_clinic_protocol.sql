-- RLS deliberately hides private and withdrawn successors from peers. Return
-- only eligibility of an already shared row; never reveal successor metadata.
CREATE FUNCTION private.current_clinic_playbook(candidate uuid, clinic uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.workbench_library l
   WHERE l.id=candidate AND l.practice_id=clinic AND l.kind='playbook' AND l.approved AND NOT l.withdrawn
     AND public.workbench_provider(clinic,auth.uid()) AND public.workbench_provider(clinic,l.physician_id)
     AND NOT EXISTS(SELECT 1 FROM public.workbench_library newer
       WHERE newer.physician_id=l.physician_id AND newer.family_id=l.family_id AND newer.version>l.version))
$$;
REVOKE ALL ON FUNCTION private.current_clinic_playbook(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.current_clinic_playbook(uuid,uuid) TO authenticated;
