-- Fixed topic identifiers only. Neither a clinical question nor any chart identifier belongs here.
CREATE TABLE private.guidance_topic_requests (
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  topic text NOT NULL CHECK(topic IN ('sleep','breast-screening','colorectal-screening','cervical-screening','lung-screening','fracture-prevention','blood-pressure','diabetes-monitoring','kidney-monitoring','immunization','medication-coverage','other-prevention')),
  PRIMARY KEY(practice_id,physician_id,topic)
);
ALTER TABLE private.guidance_topic_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.guidance_topic_requests FROM PUBLIC,anon,authenticated;
GRANT SELECT, INSERT, DELETE ON private.guidance_topic_requests TO authenticated;
CREATE POLICY self_topic_request ON private.guidance_topic_requests TO authenticated
 USING(physician_id=auth.uid() AND public.workbench_provider(practice_id,auth.uid()))
 WITH CHECK(physician_id=auth.uid() AND public.workbench_provider(practice_id,auth.uid()));
-- Clinicians can see counts but never their colleagues' identities or individual requests.
CREATE FUNCTION private.guidance_topic_totals(practice uuid) RETURNS TABLE(topic text,total integer)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
   SELECT r.topic,count(*)::integer FROM private.guidance_topic_requests r
   WHERE r.practice_id=practice AND public.workbench_provider(practice,auth.uid())
     AND public.workbench_provider(practice,r.physician_id) GROUP BY r.topic
 $$;
REVOKE ALL ON FUNCTION private.guidance_topic_totals(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.guidance_topic_totals(uuid) TO authenticated;
