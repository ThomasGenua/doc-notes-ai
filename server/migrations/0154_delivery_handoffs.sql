-- One front-desk assignment per planned retry. Later reviews supersede it,
-- including a clinician taking the work back. No message or destination is copied.
CREATE TABLE private.delivery_handoffs (
  physician_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  revision integer NOT NULL,
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  practice_name text NOT NULL,
  allowed_at timestamptz NOT NULL,
  primary_id uuid NOT NULL,
  primary_name text NOT NULL,
  primary_joined timestamptz NOT NULL,
  backup_id uuid,
  backup_name text,
  backup_joined timestamptz,
  outcome text CHECK(outcome IN ('reached','no_answer','needs_clinician')),
  reported_by uuid,
  reported_at timestamptz,
  PRIMARY KEY (physician_id,attempt_id,revision),
  FOREIGN KEY (physician_id,attempt_id,revision)
    REFERENCES private.delivery_reviews(physician_id,attempt_id,revision) ON DELETE CASCADE,
  CHECK (primary_id<>backup_id AND primary_id<>physician_id AND backup_id<>physician_id),
  CHECK ((backup_id IS NULL)=(backup_name IS NULL) AND (backup_id IS NULL)=(backup_joined IS NULL)),
  CHECK ((outcome IS NULL)=(reported_at IS NULL) AND (outcome IS NULL)=(reported_by IS NULL)),
  CHECK (reported_by IS NULL OR reported_by=primary_id OR (backup_id IS NOT NULL AND reported_by=backup_id))
);
ALTER TABLE private.delivery_handoffs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.delivery_handoffs FROM PUBLIC,anon,authenticated;
GRANT SELECT ON private.delivery_handoffs TO authenticated;
CREATE POLICY clinician_handoff_history ON private.delivery_handoffs FOR SELECT TO authenticated
  USING (physician_id=auth.uid() AND EXISTS (
    SELECT FROM private.delivery_reviews r WHERE r.physician_id=delivery_handoffs.physician_id
      AND r.attempt_id=delivery_handoffs.attempt_id AND r.revision=delivery_handoffs.revision
  ));

-- Share the exact consent, archive, failure and review rules with the API's
-- privileged front-desk transaction. Parameterized functions are invoker-only
-- and inaccessible to users. The owner wrapper remains bound to auth.uid().
CREATE FUNCTION private.delivery_attempts_for(p_owner uuid)
RETURNS TABLE (
  attempt_id uuid, patient_id uuid, channel text, kind text, attempted_at timestamptz,
  state text, delivery text, revision integer, decision text, due_on date
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 WITH attempts AS (
  SELECT t.id,t.patient_id,'sms' AS channel,t.provider_id,t.kind,t.consent_verified_at AS at,t.state
  FROM private.clinic_texts t WHERE t.physician_id=p_owner
  UNION ALL
  SELECT n.id,n.patient_id,'email',n.provider_message_id,n.kind,n.sent_at,
    CASE WHEN n.status='sent' THEN 'accepted' ELSE n.status END
  FROM public.notification_log n WHERE n.physician_id=p_owner AND n.channel='email'
  UNION ALL
  SELECT v.attempt_id,v.patient_id,'email',v.provider_id,'visit-reminder',v.reserved_at,
    CASE WHEN v.provider_id IS NULL THEN 'unknown' ELSE 'accepted' END
  FROM private.visit_mail_reservations v WHERE v.physician_id=p_owner AND NOT EXISTS(
   SELECT FROM public.notification_log n WHERE n.physician_id=v.physician_id AND n.patient_id=v.patient_id
      AND n.event_key=v.event_key AND n.kind='visit-reminder')
 ), visible AS (
  SELECT a.id,a.patient_id,a.channel,a.kind,a.at,a.state,
    CASE WHEN a.state='suppressed' THEN 'suppressed'
         ELSE coalesce(d.outcome,CASE WHEN a.state='failed' THEN 'failed' ELSE 'unverified' END) END AS outcome,
    (coalesce(d.checked_at,a.at) AT TIME ZONE coalesce(nullif(current_setting('app.clinic_time_zone',true),''),'America/Toronto'))::date AS failed_on
  FROM attempts a JOIN public.patients p ON p.id=a.patient_id AND p.physician_id=p_owner AND p.archived_at IS NULL
  LEFT JOIN private.clinic_delivery d ON d.channel=a.channel AND d.provider_id=a.provider_id
  WHERE NOT EXISTS(SELECT FROM public.consent_directives c WHERE c.patient_id=p.id AND c.physician_id=p_owner
    AND c.effective_on<=public.clinic_today() AND (c.withdrawn_on IS NULL OR c.withdrawn_on>public.clinic_today()))
 )
 SELECT v.id,v.patient_id,v.channel,v.kind,v.at,v.state,v.outcome,coalesce(r.revision,0),
   CASE WHEN r.delivery=v.outcome THEN r.decision END,
   CASE WHEN v.outcome IN ('failed','bounced') THEN
    CASE WHEN r.delivery IS DISTINCT FROM v.outcome THEN v.failed_on
         WHEN r.decision='retry' THEN r.due_on
         WHEN r.decision='reopen' THEN v.failed_on END
   END
 FROM visible v
 LEFT JOIN LATERAL (
   SELECT h.delivery,h.revision,h.decision,h.due_on FROM private.delivery_reviews h
   WHERE h.physician_id=p_owner AND h.patient_id=v.patient_id AND h.attempt_id=v.id
   ORDER BY h.revision DESC LIMIT 1
 ) r ON v.outcome IN ('failed','bounced')
$$;
REVOKE ALL ON FUNCTION private.delivery_attempts_for(uuid) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION private.delivery_attempts()
RETURNS TABLE (
  attempt_id uuid, patient_id uuid, channel text, kind text, attempted_at timestamptz,
  state text, delivery text, revision integer, decision text, due_on date
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM private.delivery_attempts_for(auth.uid())
$$;

-- Count seats before filtering inactive accounts or missing two-factor. The
-- write path also locks and verifies each recipient with confirmFrontDesk.
CREATE TYPE private.delivery_staff_member AS (
  practice_id uuid, practice_name text, allowed_at timestamptz, id uuid, name text, joined_at timestamptz
);
CREATE FUNCTION private.delivery_staff_for(p_owner uuid,grace integer)
RETURNS SETOF private.delivery_staff_member LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH eligible AS (
   SELECT a.practice_id,c.name,a.allowed_at,s.seats
   FROM public.practice_front_desk_access a
   JOIN public.practice_members m ON m.practice_id=a.practice_id AND m.user_id=a.physician_id
     AND m.is_active AND m.role IN ('owner','admin','provider')
   JOIN public.users u ON u.id=m.user_id AND u.is_active
   JOIN public.practices c ON c.id=m.practice_id
   JOIN public.practice_staff_subscriptions s ON s.practice_id=a.practice_id
   WHERE a.physician_id=p_owner AND (s.status='active' OR (s.status='past_due' AND grace BETWEEN 1 AND 30
     AND now()<s.current_period_start+grace*interval '24 hours'))
 ), roster AS (
   SELECT e.*,m.user_id,m.joined_at,row_number() OVER(PARTITION BY e.practice_id ORDER BY m.joined_at,m.user_id) AS seat
   FROM eligible e JOIN public.practice_members m ON m.practice_id=e.practice_id AND m.is_active AND m.role='staff'
 )
 SELECT r.practice_id,r.name,r.allowed_at,r.user_id,
    coalesce(nullif(trim(p.full_name),''),nullif(trim(u.user_metadata->>'full_name'),''),'Staff '||left(r.user_id::text,8)),r.joined_at
 FROM roster r JOIN public.users u ON u.id=r.user_id AND u.is_active
 LEFT JOIN public.profiles p ON p.user_id=r.user_id
 LEFT JOIN public.practice_front_desk_policy pol ON pol.practice_id=r.practice_id
 WHERE r.seat<=r.seats AND (NOT coalesce(pol.require_two_factor,false) OR coalesce(p.two_factor_enabled,false))
$$;
REVOKE ALL ON FUNCTION private.delivery_staff_for(uuid,integer) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.delivery_staff(grace integer)
RETURNS SETOF private.delivery_staff_member LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM private.delivery_staff_for(auth.uid(),grace)
$$;
REVOKE ALL ON FUNCTION private.delivery_staff(integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.delivery_staff(integer) TO authenticated;

-- Exactly one live recipient. An eligible backup takes over on the first
-- overdue clinic day or when the primary loses eligibility. A staff report
-- returns the item to the clinician and never acknowledges a clinical task.
CREATE TYPE private.delivery_work AS (
  attempt_id uuid, patient_id uuid, channel text, kind text, attempted_at timestamptz,
  state text, delivery text, revision integer, decision text, due_on date,
  source_practice uuid, practice_id uuid, recipient uuid, handoff jsonb
);
CREATE FUNCTION private.delivery_work_for(p_owner uuid,grace integer)
RETURNS SETOF private.delivery_work LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH staff AS MATERIALIZED (SELECT * FROM private.delivery_staff_for(p_owner,grace))
 SELECT a.*,t.practice_id,h.practice_id,w.recipient,
   CASE WHEN h.revision IS NOT NULL THEN jsonb_build_object(
     'practice',h.practice_name,'primary',h.primary_name,'backup',h.backup_name,
     'active',CASE WHEN w.recipient=h.primary_id THEN 'primary' WHEN w.recipient=h.backup_id THEN 'backup' END,
     'outcome',h.outcome,'reportedAt',h.reported_at,
     'reporter',CASE WHEN h.reported_by=h.primary_id THEN h.primary_name WHEN h.reported_by=h.backup_id THEN h.backup_name END
   ) END
 FROM private.delivery_attempts_for(p_owner) a
 LEFT JOIN private.clinic_texts t ON a.channel='sms' AND t.id=a.attempt_id AND t.physician_id=p_owner
 LEFT JOIN private.delivery_handoffs h ON h.physician_id=p_owner AND h.attempt_id=a.attempt_id
   AND h.revision=a.revision AND a.decision='retry' AND a.due_on IS NOT NULL
   AND (a.channel<>'sms' OR t.practice_id=h.practice_id)
 LEFT JOIN staff main ON main.practice_id=h.practice_id AND main.id=h.primary_id
   AND main.joined_at=h.primary_joined AND main.allowed_at=h.allowed_at
 LEFT JOIN staff backup ON backup.practice_id=h.practice_id AND backup.id=h.backup_id
   AND backup.joined_at=h.backup_joined AND backup.allowed_at=h.allowed_at
 CROSS JOIN LATERAL (SELECT CASE WHEN h.outcome IS NOT NULL THEN NULL
   WHEN backup.id IS NOT NULL AND (main.id IS NULL OR a.due_on<public.clinic_today()) THEN backup.id
   ELSE main.id END AS recipient) w
$$;
REVOKE ALL ON FUNCTION private.delivery_work_for(uuid,integer) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION private.delivery_work(grace integer)
RETURNS SETOF private.delivery_work LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM private.delivery_work_for(auth.uid(),grace)
$$;
REVOKE ALL ON FUNCTION private.delivery_work(integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.delivery_work(integer) TO authenticated;
