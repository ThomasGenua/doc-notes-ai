-- Lifecycle safeguards and private, in-app reminder preferences.
-- No historical status is rewritten. Unexpected legacy values fail migration
-- with an actionable, non-PHI error so an operator can review them explicitly.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.tasks WHERE status IS NULL OR status NOT IN ('pending','in-progress','completed','cancelled')) THEN
    RAISE EXCEPTION 'Review unsupported tasks.status values before applying 0024; no rows were changed';
  END IF;
END $$;
ALTER TABLE public.tasks ADD CONSTRAINT tasks_status_check
  CHECK (status IS NOT NULL AND status IN ('pending','in-progress','completed','cancelled'));
ALTER TABLE public.tasks ADD COLUMN reminder_acknowledged_on date,
  ADD COLUMN reminder_snoozed_until date;
ALTER TABLE public.task_events DROP CONSTRAINT task_events_action_check;
ALTER TABLE public.task_events ADD CONSTRAINT task_events_action_check
  CHECK (action IN ('completed','reopened','rescheduled','cancelled','started','acknowledged','snoozed'));

CREATE FUNCTION public.clinic_today() RETURNS date
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT (now() AT TIME ZONE COALESCE(NULLIF(current_setting('app.clinic_time_zone', true), ''), 'America/Toronto'))::date;
$$;
REVOKE ALL ON FUNCTION public.clinic_today() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.clinic_today() TO authenticated, service_role;

CREATE FUNCTION public.guard_task_lifecycle() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  -- An unchanged overdue date remains valid. Closing/reopening late work must
  -- never require falsifying when it was due.
  IF TG_OP = 'UPDATE' AND NEW.due_date IS DISTINCT FROM OLD.due_date
    AND NEW.due_date < public.clinic_today() THEN
    RAISE EXCEPTION 'due date has passed in the clinic timezone' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'UPDATE' AND
    (NEW.status IS DISTINCT FROM OLD.status OR NEW.closure_outcome IS DISTINCT FROM OLD.closure_outcome) THEN
    IF NEW.status IN ('completed','cancelled') AND NEW.closure_outcome IS NULL THEN
      RAISE EXCEPTION 'closing a reminder requires an outcome' USING ERRCODE = '22023';
    END IF;
    IF NEW.status IN ('pending','in-progress') AND (NEW.closure_outcome IS NOT NULL OR NEW.closure_note IS NOT NULL) THEN
      RAISE EXCEPTION 'an open reminder cannot carry a closure reason' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.status IN ('completed','cancelled') THEN
    RAISE EXCEPTION 'new reminders must start open' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.due_date IS DISTINCT FROM OLD.due_date) THEN
    -- Changing the work invalidates its old reminder acknowledgement/snooze.
    NEW.reminder_acknowledged_on := NULL;
    NEW.reminder_snoozed_until := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_guard_lifecycle BEFORE INSERT OR UPDATE ON public.tasks
FOR EACH ROW EXECUTE FUNCTION public.guard_task_lifecycle();

-- Capture lifecycle writes regardless of the caller. The RPC below no longer
-- inserts its own event: one database mutation produces exactly one history row.
CREATE FUNCTION public.audit_task_lifecycle() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status OR NEW.due_date IS DISTINCT FROM OLD.due_date
     OR NEW.closure_outcome IS DISTINCT FROM OLD.closure_outcome OR NEW.closure_note IS DISTINCT FROM OLD.closure_note THEN
    INSERT INTO public.task_events(task_id, physician_id, action, from_status, to_status,
      from_due_date, to_due_date, outcome, note, source_note_id, source_note_version)
    VALUES(NEW.id, NEW.physician_id,
      CASE WHEN NEW.status IS DISTINCT FROM OLD.status THEN
        CASE NEW.status WHEN 'completed' THEN 'completed' WHEN 'cancelled' THEN 'cancelled'
          WHEN 'in-progress' THEN 'started' ELSE 'reopened' END
        ELSE 'rescheduled' END,
      OLD.status, NEW.status, OLD.due_date, NEW.due_date, NEW.closure_outcome,
      COALESCE(NULLIF(current_setting('app.task_action_note', true), ''), NEW.closure_note), OLD.source_note_id, OLD.source_note_version);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_audit_lifecycle AFTER UPDATE ON public.tasks
FOR EACH ROW EXECUTE FUNCTION public.audit_task_lifecycle();

CREATE OR REPLACE FUNCTION public.act_on_follow_up_task(
  p_task_id uuid,
  p_action text,
  p_expected_updated_at text,
  p_outcome text DEFAULT NULL,
  p_due_date text DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_prior jsonb;
  v_task public.tasks;
  v_expected timestamptz;
  v_to_status text;
  v_to_due date;
  v_outcome text;
  v_note text;
  v_updated public.tasks;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  v_prior := public.prior_command('act_on_follow_up_task', p_idempotency_key);
  IF v_prior IS NOT NULL THEN
    RETURN v_prior || jsonb_build_object('idempotent', true);
  END IF;

  IF p_action IS NULL OR p_action NOT IN ('complete', 'reopen', 'reschedule', 'cancel') THEN
    RAISE EXCEPTION 'unknown action %', COALESCE(p_action, '(null)') USING ERRCODE = '22023';
  END IF;

  -- Read under the caller's own RLS and hold the row. The lock closes the
  -- window between deciding the transition is legal and writing it; the token
  -- check below closes the much longer window between the browser rendering
  -- the task and the clinician clicking.
  SELECT * INTO v_task FROM public.tasks WHERE id = p_task_id FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'task not found' USING ERRCODE = '42501';
  END IF;

  -- Belt and braces over RLS, as in create_note_follow_up_tasks: if a future
  -- policy widened SELECT on tasks to a covering clinician, this would start
  -- closing another physician's commitments without it.
  IF v_task.physician_id <> v_actor THEN
    RAISE EXCEPTION 'task not found' USING ERRCODE = '42501';
  END IF;

  IF COALESCE(btrim(p_expected_updated_at), '') = '' THEN
    RAISE EXCEPTION 'expected_updated_at is required' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_expected := p_expected_updated_at::timestamptz;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'expected_updated_at is not a timestamp' USING ERRCODE = '22023';
  END;

  IF v_task.updated_at IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'task changed since it was read'
      USING ERRCODE = '40001',
            DETAIL = format('read at %s, task was last changed at %s', v_expected, v_task.updated_at);
  END IF;

  v_note := NULLIF(btrim(COALESCE(p_note, '')), '');
  IF length(COALESCE(v_note, '')) > 2000 THEN
    RAISE EXCEPTION 'note is too long' USING ERRCODE = '22023';
  END IF;
  v_outcome := NULLIF(btrim(COALESCE(p_outcome, '')), '');

  IF p_action = 'complete' THEN
    IF v_task.status NOT IN ('pending', 'in-progress') THEN
      RAISE EXCEPTION 'only an open reminder can be completed'
        USING ERRCODE = '55000', DETAIL = format('this one is %s', v_task.status);
    END IF;
    -- Required, and from a vocabulary about the reminder. A bare "done" is the
    -- thing this feature must not record, because the next reader takes it to
    -- mean the referral went.
    IF v_outcome IS NULL OR v_outcome NOT IN ('actioned-elsewhere', 'no-action-needed') THEN
      RAISE EXCEPTION 'completing a reminder needs an outcome' USING ERRCODE = '22023';
    END IF;
    v_to_status := 'completed';
    v_to_due := v_task.due_date;

  ELSIF p_action = 'cancel' THEN
    IF v_task.status NOT IN ('pending', 'in-progress') THEN
      RAISE EXCEPTION 'only an open reminder can be cancelled'
        USING ERRCODE = '55000', DETAIL = format('this one is %s', v_task.status);
    END IF;
    IF v_outcome IS NULL
      OR v_outcome NOT IN ('no-longer-indicated', 'patient-declined', 'duplicate', 'created-in-error')
    THEN
      RAISE EXCEPTION 'cancelling a reminder needs a reason' USING ERRCODE = '22023';
    END IF;
    v_to_status := 'cancelled';
    v_to_due := v_task.due_date;

  ELSIF p_action = 'reopen' THEN
    IF v_task.status NOT IN ('completed', 'cancelled') THEN
      RAISE EXCEPTION 'only a closed reminder can be reopened'
        USING ERRCODE = '55000', DETAIL = format('this one is %s', v_task.status);
    END IF;
    -- Reopening states nothing about the work, so it carries no outcome. The
    -- previous one stays in the history; it is cleared from the task because
    -- the task is open again.
    v_outcome := NULL;
    v_to_status := 'pending';
    v_to_due := v_task.due_date;

  ELSE -- reschedule
    IF v_task.status NOT IN ('pending', 'in-progress') THEN
      RAISE EXCEPTION 'only an open reminder can be rescheduled'
        USING ERRCODE = '55000', DETAIL = format('this one is %s; reopen it first', v_task.status);
    END IF;
    v_outcome := NULL;
    v_to_status := v_task.status;
    -- An empty string clears the date. "No due date" is a legitimate and
    -- common outcome on the way in (create_note_follow_up_tasks accepts it),
    -- so it has to be reachable on the way through as well.
    BEGIN
      v_to_due := NULLIF(btrim(COALESCE(p_due_date, '')), '')::date;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'due date is not a calendar date' USING ERRCODE = '22023';
    END;
    IF v_to_due IS NOT DISTINCT FROM v_task.due_date THEN
      RAISE EXCEPTION 'that is already the due date' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Preserve the clinician's rescheduling/reopen note for the trigger's audit.
  PERFORM set_config('app.task_action_note', COALESCE(v_note, ''), true);

  -- The update names every column it changes and no others. In particular
  -- source_note_id, source_note_version, source_quote, source_appointment_id,
  -- origin and proposal_fingerprint are absent: closing a commitment does not
  -- make it a different commitment, and moving source_note_version here would
  -- silently mark the task reconciled against a note nobody re-read.
  UPDATE public.tasks
     SET status = v_to_status,
         due_date = v_to_due,
         closure_outcome = v_outcome,
         closure_note = CASE WHEN v_to_status IN ('completed', 'cancelled') THEN v_note ELSE NULL END,
         completed_at = CASE
           WHEN v_to_status = 'completed' THEN now()
           WHEN v_to_status = 'cancelled' THEN v_task.completed_at
           ELSE NULL
         END
   WHERE id = p_task_id AND physician_id = v_actor
  RETURNING * INTO v_updated;

  -- Unreachable while the row is held and ownership has been checked, which is
  -- exactly why it is worth saying: if it ever becomes reachable, the history
  -- row below would otherwise record an action that did not happen.
  IF NOT FOUND THEN
    RAISE EXCEPTION 'task not found' USING ERRCODE = '42501';
  END IF;

  RETURN public.remember_command(
    'act_on_follow_up_task',
    p_idempotency_key,
    jsonb_build_object(
      'task_id', v_updated.id,
      'status', v_updated.status,
      'due_date', to_char(v_updated.due_date, 'YYYY-MM-DD'),
      'closure_outcome', v_updated.closure_outcome,
      'closure_note', v_updated.closure_note,
      'updated_at', v_updated.updated_at,
      'idempotent', false
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.act_on_follow_up_task(uuid, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.act_on_follow_up_task(uuid, text, text, text, text, text, text) TO authenticated;


-- Acknowledge means 'seen for this clinic day', never 'work completed'.
-- Snooze suppresses the in-app nudge until a chosen day, not the due date.
CREATE FUNCTION public.set_task_reminder(
  p_task_id uuid, p_expected_updated_at text, p_action text,
  p_until text DEFAULT NULL, p_idempotency_key text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_task public.tasks;
  v_prior jsonb;
  v_until date;
  v_today date := public.clinic_today();
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'not authenticated' USING ERRCODE='42501'; END IF;
  v_prior := public.prior_command('set_task_reminder', p_idempotency_key);
  IF v_prior IS NOT NULL THEN RETURN v_prior || jsonb_build_object('idempotent',true); END IF;
  SELECT * INTO v_task FROM public.tasks WHERE id=p_task_id AND physician_id=v_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found' USING ERRCODE='42501'; END IF;
  IF v_task.updated_at IS DISTINCT FROM p_expected_updated_at::timestamptz THEN
    RAISE EXCEPTION 'task changed' USING ERRCODE='40001';
  END IF;
  IF v_task.status NOT IN ('pending','in-progress') OR v_task.due_date IS NULL OR v_task.due_date > v_today THEN
    RAISE EXCEPTION 'only due open reminders can be acknowledged or snoozed' USING ERRCODE='55000';
  END IF;
  IF p_action = 'snooze' THEN
    IF p_until IS NULL OR p_until !~ '^\d{4}-\d{2}-\d{2}$' THEN
      RAISE EXCEPTION 'snooze needs a calendar date' USING ERRCODE='22023';
    END IF;
    v_until := p_until::date;
    IF v_until <= v_today OR v_until > v_today + 30 THEN
      RAISE EXCEPTION 'snooze must be within the next 30 clinic days' USING ERRCODE='22023';
    END IF;
  ELSIF p_action IS DISTINCT FROM 'acknowledge' THEN
    RAISE EXCEPTION 'unknown reminder action' USING ERRCODE='22023';
  END IF;
  UPDATE public.tasks SET
    reminder_acknowledged_on = CASE WHEN p_action='acknowledge' THEN v_today ELSE NULL END,
    reminder_snoozed_until = v_until
  WHERE id=p_task_id RETURNING * INTO v_task;
  INSERT INTO public.task_events(task_id, physician_id, action, from_status, to_status,
    from_due_date, to_due_date, note, source_note_id, source_note_version)
  VALUES(v_task.id,v_actor,CASE p_action WHEN 'snooze' THEN 'snoozed' ELSE 'acknowledged' END,
    v_task.status,v_task.status,v_task.due_date,v_task.due_date,
    COALESCE(v_until,v_today)::text,v_task.source_note_id,v_task.source_note_version);
  RETURN public.remember_command('set_task_reminder',p_idempotency_key,
    jsonb_build_object('task_id',v_task.id,'updated_at',v_task.updated_at,'idempotent',false));
END $$;
REVOKE ALL ON FUNCTION public.set_task_reminder(uuid,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_task_reminder(uuid,text,text,text,text) TO authenticated;

CREATE FUNCTION public.due_task_reminders(p_limit integer DEFAULT 20)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH eligible AS (
    SELECT t.* FROM public.tasks t WHERE physician_id=auth.uid()
      AND status IN ('pending','in-progress') AND due_date <= public.clinic_today()
      AND (reminder_acknowledged_on IS NULL OR reminder_acknowledged_on < public.clinic_today())
      AND (reminder_snoozed_until IS NULL OR reminder_snoozed_until <= public.clinic_today())
  ), page AS (
    SELECT id,title,patient_name,source_note_id,due_date,status,updated_at
    FROM eligible ORDER BY due_date,id LIMIT LEAST(GREATEST(p_limit,1),1000)
  ) SELECT jsonb_build_object('today',public.clinic_today(), 'total',(SELECT count(*) FROM eligible),
    'rows',COALESCE((SELECT jsonb_agg(to_jsonb(page)) FROM page),'[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.due_task_reminders(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.due_task_reminders(integer) TO authenticated;
