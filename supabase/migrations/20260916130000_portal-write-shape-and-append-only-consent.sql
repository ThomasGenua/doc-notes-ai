-- Four follow-ups to 20260916120000, each one a place where a policy pinned
-- WHO may write but not WHAT they may write, or where an append-only guarantee
-- was a comment rather than a trigger.

-- ------------------------------------------------ portal: booking shape
-- The portal INSERT policy pinned patient_id and physician_id. Everything
-- else was the caller's to choose, and the portal is reachable with a session
-- token and a curl: overlap_override = true skips the conflict trigger,
-- status = 'confirmed' is accepted on insert, duration_minutes is unbounded
-- (one booking can block a whole day, after which the trigger refuses every
-- other patient), and scheduled_at can be 3am or last year. The self-
-- scheduling screen only ever sends status 'scheduled', a duration taken
-- from the visit type (15–45 minutes), no override, and a future time; the
-- policy now says so.

DROP POLICY IF EXISTS "Patients can request their own appointments" ON public.appointments;
CREATE POLICY "Patients can request their own appointments"
ON public.appointments FOR INSERT TO authenticated
WITH CHECK (
  patient_id = private.current_portal_patient_id()
  AND physician_id = private.current_portal_physician_id()
  AND status = 'scheduled'
  AND overlap_override IS NOT TRUE
  AND duration_minutes BETWEEN 5 AND 60
  AND scheduled_at > now()
);

-- --------------------------------------------- portal: message recipient
-- physician_id came from the client. A patient could put a message in any
-- physician's inbox, in any practice.

DROP POLICY IF EXISTS "Patients can insert messages" ON public.portal_messages;
CREATE POLICY "Patients can insert messages"
ON public.portal_messages FOR INSERT
TO authenticated
WITH CHECK (
  sender_type = 'patient'
  AND patient_id = private.current_portal_patient_id()
  AND physician_id = private.current_portal_physician_id()
);

-- ------------------------------------------- portal: feedback attribution
-- practice_id and appointment_id were unconstrained, so a patient could file
-- a survey against another practice's metrics or another patient's visit.

DROP POLICY IF EXISTS "Patients can submit their own feedback" ON public.patient_feedback;
CREATE POLICY "Patients can submit their own feedback"
ON public.patient_feedback FOR INSERT TO authenticated
WITH CHECK (
  patient_id = private.current_portal_patient_id()
  AND (
    practice_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.practice_members pm
       WHERE pm.practice_id = patient_feedback.practice_id
         AND pm.user_id = private.current_portal_physician_id()
         AND pm.is_active = true
    )
  )
  AND (
    appointment_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.appointments a
       WHERE a.id = patient_feedback.appointment_id
         AND a.patient_id = private.current_portal_patient_id()
    )
  )
);

-- ------------------------------------------- portal: what is already taken
-- The self-scheduling screen asked the appointments table which slots were
-- taken, and the portal SELECT policy answered with the patient's own
-- appointments only — so every slot always looked free, and a collision was
-- reported by the conflict trigger's raw error after the fact. Times only,
-- for the patient's own physician, over at most two days; nothing here says
-- who holds a slot.

CREATE OR REPLACE FUNCTION public.portal_booked_slots(p_from timestamptz, p_to timestamptz)
RETURNS TABLE (scheduled_at timestamptz, duration_minutes integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT a.scheduled_at, a.duration_minutes
    FROM public.appointments a
   WHERE a.physician_id = private.current_portal_physician_id()
     AND a.scheduled_at >= p_from
     AND a.scheduled_at <= p_to
     AND p_to - p_from <= interval '2 days'
     AND a.status NOT IN ('cancelled', 'no-show')
   ORDER BY a.scheduled_at;
$$;

REVOKE ALL ON FUNCTION public.portal_booked_slots(timestamptz, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.portal_booked_slots(timestamptz, timestamptz) TO authenticated, service_role;

-- ------------------------------------------ consent events: append-only
-- The table has no UPDATE or DELETE policy, which stops the API role, and a
-- comment saying history is never rewritten — which stops nobody holding the
-- admin connection. audit_logs has a trigger for this; consent history is
-- the other record a regulator reads, and gets the same one. Account
-- deletion arms app.allow_destructive_purge before its deletes, as it
-- already must for patients, so it is unaffected.

CREATE OR REPLACE FUNCTION public.patient_ai_consent_events_block_mutations()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF public.destructive_purge_allowed() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  RAISE EXCEPTION 'patient_ai_consent_events is append-only; record a new event'
    USING ERRCODE = '42501';
END $$;

REVOKE ALL ON FUNCTION public.patient_ai_consent_events_block_mutations() FROM PUBLIC;

DROP TRIGGER IF EXISTS patient_ai_consent_events_no_update ON public.patient_ai_consent_events;
CREATE TRIGGER patient_ai_consent_events_no_update
  BEFORE UPDATE ON public.patient_ai_consent_events
  FOR EACH ROW EXECUTE FUNCTION public.patient_ai_consent_events_block_mutations();

DROP TRIGGER IF EXISTS patient_ai_consent_events_no_delete ON public.patient_ai_consent_events;
CREATE TRIGGER patient_ai_consent_events_no_delete
  BEFORE DELETE ON public.patient_ai_consent_events
  FOR EACH ROW EXECUTE FUNCTION public.patient_ai_consent_events_block_mutations();

-- ------------------------------------------------ session-token tables
-- 0004 disabled RLS on these three and 0005's sweep then granted full DML on
-- every public table to `authenticated`, so the API role could read or delete
-- any user's refresh-token rows and clear login_attempts (the lockout
-- counter). Every access the server makes to them runs on the admin
-- connection, which owns the tables and needs no grant; the API role never
-- touches them and now cannot.

REVOKE SELECT, INSERT, UPDATE, DELETE
  ON public.refresh_tokens, public.one_time_tokens, public.login_attempts
  FROM authenticated;
