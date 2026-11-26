-- Definitions are shared. Runs and their comparison points belong to a single
-- clinician. Never store chart content in a definition or a historical run.
CREATE TABLE private.booking_routines(
  id uuid PRIMARY KEY,practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 72),
  due_window text NOT NULL CHECK(due_window IN('next_week','next_seven','overdue')),
  call_filter text NOT NULL CHECK(call_filter IN('no_next','due_calls','outstanding','declined')),
  version int NOT NULL DEFAULT 1 CHECK(version>0),archived boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX booking_routine_name ON private.booking_routines(practice_id,lower(name)) WHERE NOT archived;
CREATE TABLE private.booking_routine_runs(
  id uuid PRIMARY KEY,routine_id uuid NOT NULL REFERENCES private.booking_routines(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,version int NOT NULL,
  ran_at timestamptz NOT NULL DEFAULT clock_timestamp(),expected_previous uuid,previous_id uuid REFERENCES private.booking_routine_runs(id) ON DELETE SET NULL
);
CREATE INDEX booking_routine_comparison ON private.booking_routine_runs(routine_id,physician_id,ran_at DESC);
CREATE TABLE private.booking_routine_entries(
  run_id uuid NOT NULL REFERENCES private.booking_routine_runs(id) ON DELETE CASCADE,
  request_id uuid NOT NULL REFERENCES private.visit_booking_requests(id) ON DELETE CASCADE,
  fingerprint text NOT NULL,PRIMARY KEY(run_id,request_id)
);
ALTER TABLE private.booking_routines ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.booking_routine_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.booking_routine_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.booking_routines,private.booking_routine_runs,private.booking_routine_entries FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON private.booking_routines TO authenticated;
GRANT UPDATE(name,due_window,call_filter,version,archived) ON private.booking_routines TO authenticated;
GRANT SELECT,INSERT,DELETE ON private.booking_routine_runs TO authenticated;
GRANT SELECT,INSERT ON private.booking_routine_entries TO authenticated;
CREATE POLICY routine_read ON private.booking_routines FOR SELECT TO authenticated USING(public.workbench_provider(practice_id,auth.uid()));
CREATE POLICY routine_create ON private.booking_routines FOR INSERT TO authenticated WITH CHECK(created_by=auth.uid() AND public.workbench_provider(practice_id,auth.uid()));
CREATE POLICY routine_edit ON private.booking_routines FOR UPDATE TO authenticated USING(created_by=auth.uid() AND public.workbench_provider(practice_id,auth.uid()))
 WITH CHECK(created_by=auth.uid() AND public.workbench_provider(practice_id,auth.uid()));
CREATE POLICY own_routine_runs ON private.booking_routine_runs TO authenticated
 USING(physician_id=auth.uid() AND EXISTS(SELECT 1 FROM private.booking_routines t WHERE t.id=routine_id))
 WITH CHECK(physician_id=auth.uid() AND EXISTS(SELECT 1 FROM private.booking_routines t WHERE t.id=routine_id AND NOT t.archived));
CREATE POLICY own_run_entries ON private.booking_routine_entries TO authenticated
 USING(EXISTS(SELECT 1 FROM private.booking_routine_runs s WHERE s.id=run_id AND s.physician_id=auth.uid()))
 WITH CHECK(EXISTS(SELECT 1 FROM private.booking_routine_runs s JOIN private.booking_routines t ON t.id=s.routine_id
   JOIN private.visit_booking_requests r ON r.practice_id=t.practice_id AND r.physician_id=s.physician_id
   WHERE s.id=run_id AND s.physician_id=auth.uid() AND r.id=request_id));

-- Only disclose membership for a staff member already named in the caller's own
-- booking history; an old assignment to a removed staff member is not a plan.
CREATE FUNCTION private.booking_owner_available(p_request uuid,p_owner uuid,p_grace_days int) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM private.visit_booking_requests r
 JOIN private.booking_callbacks c ON c.request_id=r.id AND c.owner_id=p_owner
 JOIN public.practice_front_desk_access a ON a.practice_id=r.practice_id AND a.physician_id=r.physician_id
 JOIN public.practice_members m ON m.practice_id=r.practice_id AND m.user_id=p_owner AND m.is_active AND m.role='staff'
 JOIN public.users u ON u.id=m.user_id AND u.is_active
 JOIN public.practice_staff_subscriptions s ON s.practice_id=m.practice_id
 WHERE r.id=p_request AND r.physician_id=auth.uid() AND public.workbench_provider(r.practice_id,auth.uid())
 AND (s.status='active' OR (s.status='past_due' AND p_grace_days BETWEEN 1 AND 30
   AND now()<s.current_period_start+(p_grace_days*interval '24 hours'))) AND s.seats >=
 (SELECT count(*) FROM public.practice_members x WHERE x.practice_id=m.practice_id AND x.is_active AND x.role='staff'
   AND (x.joined_at,x.user_id)<=(m.joined_at,m.user_id)))
$$;
REVOKE ALL ON FUNCTION private.booking_owner_available(uuid,uuid,int) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.booking_owner_available(uuid,uuid,int) TO authenticated;
