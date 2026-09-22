-- Follow-up commitments that can actually be closed, with a history of who
-- closed them and why.
--
-- 0008 made a note's follow-up tasks real rows with real provenance, and then
-- left them there. The pilot surface shows them on the note (the task screen is
-- `unreviewed` in viewReadiness.ts and is not in the build), and that screen
-- had exactly one action: "I have checked this", which records that a clinician
-- re-read a task against a note that moved. Nothing could complete a
-- commitment, put it off, or withdraw it. So the list only ever grew, every
-- visit's reminders accumulated against every later visit's, and the honest
-- workaround was to stop reading it.
--
-- WHAT COMPLETING ONE MEANS, AND WHAT IT MUST NEVER MEAN.
--
-- This application does not place orders, send referrals, book appointments or
-- contact patients. Those happen in other systems, and nothing here observes
-- them. So a completed reminder is a statement about the REMINDER — "this no
-- longer needs to sit on my list" — and never a statement about the clinical
-- act. That is why closing one requires an outcome from a fixed vocabulary
-- whose words are about the reminder ('actioned-elsewhere' names the elsewhere
-- in the value itself), why there is no column here for when a referral was
-- sent or to whom, and why `completed_at` is documented as the moment the
-- reminder was closed rather than the moment anything clinical happened.
--
-- A record that says "referral: complete" and is read as "referral sent" is
-- worse than no record, because the second reader cannot tell the difference.
--
-- WHAT THIS DELIBERATELY DOES NOT TOUCH. The source-note link, the version the
-- task was justified by, the quote, the appointment, the origin and the
-- fingerprint are all carried through every lifecycle action unchanged. A task
-- that is completed is still a task that came from that plan, at that version,
-- for that reason — and reconcile_task_source remains the ONLY thing that
-- moves source_note_version, because deciding the task still reflects a revised
-- note is a different judgement from deciding the work is done.

-- ---------------------------------------------------------------------------
-- Closure state on the task
-- ---------------------------------------------------------------------------

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS closure_outcome text,
  ADD COLUMN IF NOT EXISTS closure_note text;

COMMENT ON COLUMN public.tasks.closure_outcome IS
  'Why this reminder is closed, from a fixed vocabulary. It describes the REMINDER, not the clinical act: this system does not place orders, send referrals, book appointments or contact patients, and nothing here observes whether any of those happened. ''actioned-elsewhere'' means a clinician says the work was carried out in the system that does it — it is their assertion, recorded as such, not this system''s observation.';
COMMENT ON COLUMN public.tasks.closure_note IS
  'The clinician''s own words about the closure. Free text, shown with the closure, never parsed.';
COMMENT ON COLUMN public.tasks.completed_at IS
  'When the REMINDER was closed. Not when a referral was sent, an order placed, an appointment booked or a patient contacted — this system has no knowledge of any of those.';

-- Two closed states and two open ones, and the closure reason only means
-- anything alongside one of the closed ones. A completed task with no outcome
-- is either a row from before this migration or one closed by the task screen,
-- which writes status directly; both are legitimate, so this constrains the
-- combination rather than requiring the column.
ALTER TABLE public.tasks DROP CONSTRAINT IF EXISTS tasks_closure_outcome_check;
ALTER TABLE public.tasks
  ADD CONSTRAINT tasks_closure_outcome_check CHECK (
    closure_outcome IS NULL
    OR (status = 'completed' AND closure_outcome IN ('actioned-elsewhere', 'no-action-needed'))
    OR (status = 'cancelled'
        AND closure_outcome IN ('no-longer-indicated', 'patient-declined', 'duplicate', 'created-in-error'))
  );

-- ---------------------------------------------------------------------------
-- The history
-- ---------------------------------------------------------------------------

-- Append-only, like patient_ai_consent_events. An audit trail that can be
-- edited records the last story somebody told about the work rather than what
-- happened to it, and the whole reason to keep one is that a reminder which was
-- completed, reopened and completed again looks identical, in the task row, to
-- one that was completed once.
--
-- The source-note link is SNAPSHOT here rather than joined. tasks.source_note_id
-- is ON DELETE SET NULL — a task outlives its note — so a history row that
-- reached through the task would lose, at exactly the moment it matters most,
-- which note the commitment came from.
CREATE TABLE IF NOT EXISTS public.task_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('completed', 'reopened', 'rescheduled', 'cancelled')),
  from_status text NOT NULL,
  to_status text NOT NULL,
  from_due_date date,
  to_due_date date,
  outcome text,
  note text,
  source_note_id uuid,
  source_note_version integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.task_events IS
  'Append-only history of what was done to a follow-up commitment. Records actions taken on the REMINDER. It contains no assertion that a referral was sent, an order placed, an appointment booked or a patient contacted, because this system cannot observe any of those.';
COMMENT ON COLUMN public.task_events.outcome IS
  'The closure vocabulary, copied from tasks.closure_outcome at the moment of the action so a later reopen does not rewrite history.';
COMMENT ON COLUMN public.task_events.source_note_id IS
  'Snapshot, not a foreign key: tasks.source_note_id is cleared when the note is deleted, and the history has to keep saying which note the commitment came from.';

CREATE INDEX IF NOT EXISTS task_events_task_idx ON public.task_events (task_id, created_at);

ALTER TABLE public.task_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Physicians can view their own task history" ON public.task_events;
CREATE POLICY "Physicians can view their own task history"
  ON public.task_events FOR SELECT TO authenticated
  USING (physician_id = auth.uid());

DROP POLICY IF EXISTS "Physicians can append their own task history" ON public.task_events;
CREATE POLICY "Physicians can append their own task history"
  ON public.task_events FOR INSERT TO authenticated
  WITH CHECK (physician_id = auth.uid());

-- No UPDATE or DELETE policy, and the grant matches.
--
-- BOTH ROLES, and not the usual GRANT ALL TO service_role. gptdoc_api — the
-- role every authenticated request runs as — is granted membership in
-- service_role as well as authenticated (deploy and CI both do this), so a
-- privilege left on service_role is a privilege held by the API role under
-- another name. That is how 0011 came about, and it is why the sweep in 0013
-- exists.
--
-- It matters more here than the missing policies suggest. A table with RLS on
-- and no UPDATE policy answers an UPDATE by matching no rows — silently, with
-- no error — so the grant looks harmless. TRUNCATE is not like that: RLS does
-- not apply to it at all, and the privilege alone is enough to empty the
-- table. An audit history the caller can erase is not an audit history.
REVOKE ALL ON public.task_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.task_events TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Acting on a commitment
-- ---------------------------------------------------------------------------

-- One function for all four actions, deliberately. The parts that must not
-- drift between them — the ownership double-check, the row lock, the
-- optimistic-concurrency token, the idempotency receipt and the history write —
-- are the parts that would be copied four times and fixed three times.
--
-- CONCURRENT UPDATES. p_expected_updated_at is the token the caller read the
-- task at, and it is required. tasks has a BEFORE UPDATE trigger that moves
-- updated_at on every write through every path, so it catches the task screen
-- and a second browser tab as well as this one. Two tabs open on the same note,
-- one completes and the other reschedules: without this the second silently
-- reopens a closed commitment by writing the state it saw thirty seconds ago.
-- With it, the second is refused and told to re-read.
--
-- A retry after a timeout is a different case and must NOT be refused, because
-- the first attempt may well have landed and moved the token. That is what
-- p_idempotency_key is for: a replay returns the original result without
-- re-checking anything.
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

  INSERT INTO public.task_events (
    task_id, physician_id, action,
    from_status, to_status, from_due_date, to_due_date,
    outcome, note, source_note_id, source_note_version
  ) VALUES (
    p_task_id, v_actor,
    CASE p_action
      WHEN 'complete' THEN 'completed'
      WHEN 'cancel' THEN 'cancelled'
      WHEN 'reopen' THEN 'reopened'
      ELSE 'rescheduled'
    END,
    v_task.status, v_to_status, v_task.due_date, v_to_due,
    v_outcome, v_note, v_task.source_note_id, v_task.source_note_version
  );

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

-- ---------------------------------------------------------------------------
-- The history of one commitment
-- ---------------------------------------------------------------------------

-- The first entry is DERIVED from the task row rather than stored, because no
-- 'created' event exists for the tasks that already exist and writing one for
-- them during this migration would be inventing a history. The task's own
-- created_at and origin are facts either way, so the list starts with them and
-- the stored events follow.
CREATE OR REPLACE FUNCTION public.follow_up_task_history(p_task_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'task_id', t.id,
    'status', t.status,
    'origin', t.origin,
    'created_at', t.created_at,
    'source_note_id', t.source_note_id,
    'source_note_version', t.source_note_version,
    'events', COALESCE(
      (SELECT jsonb_agg(
                jsonb_build_object(
                  'id', e.id,
                  'action', e.action,
                  'from_status', e.from_status,
                  'to_status', e.to_status,
                  'from_due_date', to_char(e.from_due_date, 'YYYY-MM-DD'),
                  'to_due_date', to_char(e.to_due_date, 'YYYY-MM-DD'),
                  'outcome', e.outcome,
                  'note', e.note,
                  'source_note_id', e.source_note_id,
                  'source_note_version', e.source_note_version,
                  'created_at', e.created_at
                )
                ORDER BY e.created_at, e.id
              )
         FROM public.task_events e
        WHERE e.task_id = t.id AND e.physician_id = auth.uid()),
      '[]'::jsonb
    )
  )
    FROM public.tasks t
   WHERE t.id = p_task_id AND t.physician_id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.follow_up_task_history(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.follow_up_task_history(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- What the note's list now reports
-- ---------------------------------------------------------------------------

-- Re-declared from 0008 with the lifecycle fields added. updated_at is the
-- concurrency token: the screen reads it here and hands it straight back to
-- act_on_follow_up_task, never parsing it, so a task changed in another tab
-- since this list was drawn is refused rather than silently overwritten.
CREATE OR REPLACE FUNCTION public.note_follow_up_tasks(p_note_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', t.id,
        'title', t.title,
        'description', t.description,
        'task_type', t.task_type,
        'priority', t.priority,
        'status', t.status,
        -- to_char, not a cast: ::text on a date is locale-independent here,
        -- but being explicit keeps it 'YYYY-MM-DD' whatever DateStyle is set
        -- to, which is the shape the client parses as a calendar date.
        'due_date', to_char(t.due_date, 'YYYY-MM-DD'),
        'source_note_version', t.source_note_version,
        'source_quote', t.source_quote,
        'proposal_fingerprint', t.proposal_fingerprint,
        'source_changed', (n.version IS DISTINCT FROM t.source_note_version),
        'source_reconciled_at', t.source_reconciled_at,
        'created_at', t.created_at,
        'updated_at', t.updated_at,
        'completed_at', t.completed_at,
        'closure_outcome', t.closure_outcome,
        'closure_note', t.closure_note,
        'event_count', (SELECT count(*) FROM public.task_events e WHERE e.task_id = t.id)
      )
      ORDER BY t.created_at
    ),
    '[]'::jsonb
  )
    FROM public.tasks t
    JOIN public.patient_notes n ON n.id = t.source_note_id
   WHERE t.source_note_id = p_note_id
     AND t.physician_id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.note_follow_up_tasks(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.note_follow_up_tasks(uuid) TO authenticated;
