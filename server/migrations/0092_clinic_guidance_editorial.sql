-- Clinic planning only. This table cannot publish or grant clinical release.
CREATE TABLE private.guidance_editorial_work (
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  topic text NOT NULL CHECK(topic IN ('sleep','breast-screening','colorectal-screening','cervical-screening','lung-screening','fracture-prevention','blood-pressure','diabetes-monitoring','kidney-monitoring','immunization','medication-coverage','other-prevention')),
  review_due date NOT NULL, started_at timestamptz NOT NULL DEFAULT now(),
  started_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  PRIMARY KEY(practice_id,topic)
);
ALTER TABLE private.guidance_editorial_work ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.guidance_editorial_work FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON private.guidance_editorial_work TO authenticated;
CREATE POLICY editorial_read ON private.guidance_editorial_work FOR SELECT TO authenticated
 USING(public.workbench_provider(practice_id,auth.uid()));
CREATE POLICY editorial_start ON private.guidance_editorial_work FOR INSERT TO authenticated
 WITH CHECK(started_by=auth.uid() AND review_due>=public.clinic_today() AND public.workbench_provider(practice_id,auth.uid())
   AND guidance_editorial_work.topic IN (SELECT t.topic FROM private.guidance_topic_totals(guidance_editorial_work.practice_id) t ORDER BY t.total DESC,t.topic COLLATE "C" LIMIT 3) AND EXISTS(
   SELECT 1 FROM public.practice_members m WHERE m.practice_id=guidance_editorial_work.practice_id AND m.user_id=auth.uid() AND m.is_active AND m.role='owner'));
