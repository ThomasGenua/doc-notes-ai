-- Follow-up tasks that know which note they came from.
--
-- The note-to-task dialog already existed and recorded its provenance like
-- this:
--
--     description: `${text}\n\nRef: Note ID ${noteId}`
--
-- which is not a relationship. Nothing can join on it, nothing validates it,
-- a clinician editing the description destroys it, and it records the note but
-- not WHICH VERSION of the note — so a task created from a plan that was later
-- rewritten still points at the note and there is no way to know the text it
-- was justified by has gone. It also let the browser choose the patient_id and
-- the physician_id for the row, which means the only thing standing between a
-- task and the wrong chart was the client sending the right value.
--
-- This migration makes the link structural, records the version and the
-- passage the proposal was read from, and moves creation into one function
-- that resolves the patient and the encounter FROM THE NOTE rather than from
-- the request.

-- ---------------------------------------------------------------------------
-- Provenance columns
-- ---------------------------------------------------------------------------

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS source_note_id uuid REFERENCES public.patient_notes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS source_note_version integer,
  ADD COLUMN IF NOT EXISTS source_quote text,
  ADD COLUMN IF NOT EXISTS source_appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS proposal_fingerprint text,
  -- Set by the clinician when they have re-read a task against a note that
  -- changed under it. Never set automatically: reconciling is a judgement
  -- about whether the work still stands, and a flag the system clears itself
  -- is one that stops meaning anything.
  ADD COLUMN IF NOT EXISTS source_reconciled_at timestamptz;

COMMENT ON COLUMN public.tasks.source_note_id IS
  'The note whose documented plan this task came from. ON DELETE SET NULL: a task outlives its note, and losing the link is better than losing the work.';
COMMENT ON COLUMN public.tasks.source_note_version IS
  'patient_notes.version at the moment of creation. A task is justified by the text that existed then, not by whatever the note says now.';
COMMENT ON COLUMN public.tasks.source_quote IS
  'The passage the proposal was read from, stored so provenance survives an edit to either side.';
COMMENT ON COLUMN public.tasks.origin IS
  'manual | note-review. Distinguishes a task a clinician typed from one accepted out of a generated proposal.';
COMMENT ON COLUMN public.tasks.proposal_fingerprint IS
  'Identity of the proposal within its note, so re-running extraction cannot create the same task twice.';

ALTER TABLE public.tasks
  DROP CONSTRAINT IF EXISTS tasks_origin_check;
ALTER TABLE public.tasks
  ADD CONSTRAINT tasks_origin_check CHECK (origin IN ('manual', 'note-review'));

-- Reopening the workflow lists what this note has already produced, and the
-- note view shows its tasks. Both read by note.
CREATE INDEX IF NOT EXISTS tasks_source_note_idx
  ON public.tasks (source_note_id)
  WHERE source_note_id IS NOT NULL;

-- The duplicate guard, as a constraint rather than as a check in application
-- code. A double-click, a retried request and a second extraction all arrive
-- as separate inserts; only the database sees all of them.
--
-- Scoped to the physician as well as the note because two clinicians working
-- the same chart legitimately keep their own task lists, and a unique index on
-- the note alone would let the first one silently swallow the second's.
CREATE UNIQUE INDEX IF NOT EXISTS tasks_note_proposal_unique
  ON public.tasks (physician_id, source_note_id, proposal_fingerprint)
  WHERE source_note_id IS NOT NULL AND proposal_fingerprint IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Creating a reviewed selection, atomically
-- ---------------------------------------------------------------------------

-- Everything the client sends about identity is ignored. The patient, the
-- encounter and the owning physician are read from the note row, under the
-- caller's own RLS — so a request naming another clinician's note finds
-- nothing and is refused, and a request naming this clinician's note cannot
-- file the tasks against a different patient than the note belongs to.
--
-- p_note_version is the staleness gate. The client sends the version it
-- reviewed against; if the note has been edited since, every proposal in the
-- request was read from text that no longer exists and the whole call is
-- refused rather than partly applied.
CREATE OR REPLACE FUNCTION public.create_note_follow_up_tasks(
  p_note_id uuid,
  p_note_version integer,
  p_tasks jsonb,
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
  v_note public.patient_notes;
  v_task jsonb;
  v_row public.tasks;
  v_created jsonb := '[]'::jsonb;
  v_duplicates jsonb := '[]'::jsonb;
  v_due date;
  v_fingerprint text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  -- Replaying a request that already succeeded returns what it returned the
  -- first time. This is what makes a timeout safe to retry: the client cannot
  -- tell whether the first attempt landed, and without this the honest
  -- response to that uncertainty is to create the tasks again.
  v_prior := public.prior_command('create_note_follow_up_tasks', p_idempotency_key);
  IF v_prior IS NOT NULL THEN
    RETURN v_prior;
  END IF;

  IF jsonb_typeof(p_tasks) <> 'array' THEN
    RAISE EXCEPTION 'tasks must be an array' USING ERRCODE = '22023';
  END IF;

  -- SELECT, not a join on the insert: the row is read under RLS, so a note
  -- belonging to another clinician simply is not visible and this raises the
  -- same not-found as a note id that does not exist. Which is the right
  -- answer — telling a caller that a note exists but is not theirs is itself
  -- a disclosure.
  SELECT * INTO v_note
    FROM public.patient_notes
   WHERE id = p_note_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'note not found' USING ERRCODE = '42501';
  END IF;

  -- Belt and braces over RLS. If a future policy widened SELECT on notes —
  -- to a covering clinician, say — this function would start writing tasks
  -- owned by one physician from another's note without it.
  IF v_note.physician_id <> v_actor THEN
    RAISE EXCEPTION 'note not found' USING ERRCODE = '42501';
  END IF;

  IF p_note_version IS NOT NULL AND v_note.version <> p_note_version THEN
    RAISE EXCEPTION 'note changed during review'
      USING ERRCODE = '40001',
            DETAIL = format('reviewed version %s, note is now version %s', p_note_version, v_note.version);
  END IF;

  FOR v_task IN SELECT * FROM jsonb_array_elements(p_tasks)
  LOOP
    IF COALESCE(btrim(v_task->>'title'), '') = '' THEN
      RAISE EXCEPTION 'every task needs a title' USING ERRCODE = '22023';
    END IF;

    v_fingerprint := NULLIF(btrim(COALESCE(v_task->>'fingerprint', '')), '');
    IF v_fingerprint IS NULL THEN
      RAISE EXCEPTION 'every task needs a fingerprint' USING ERRCODE = '22023';
    END IF;

    -- A date, parsed as a date. The column is `date` and the value arrives as
    -- 'YYYY-MM-DD'; casting it to timestamptz anywhere on the way in is what
    -- moves a follow-up to the previous day west of Greenwich.
    v_due := NULLIF(btrim(COALESCE(v_task->>'due_date', '')), '')::date;

    INSERT INTO public.tasks (
      physician_id, patient_id, patient_name,
      title, description, task_type, priority, status,
      due_date,
      source_note_id, source_note_version, source_quote, source_appointment_id,
      origin, proposal_fingerprint
    ) VALUES (
      v_actor,
      -- From the note. Not from the request: this is the one field where a
      -- client-supplied value files a patient's follow-up on another chart.
      v_note.patient_id,
      v_note.patient_name,
      btrim(v_task->>'title'),
      NULLIF(btrim(COALESCE(v_task->>'description', '')), ''),
      COALESCE(NULLIF(btrim(COALESCE(v_task->>'task_type', '')), ''), 'general'),
      COALESCE(NULLIF(btrim(COALESCE(v_task->>'priority', '')), ''), 'medium'),
      'pending',
      v_due,
      v_note.id,
      v_note.version,
      NULLIF(btrim(COALESCE(v_task->>'source_quote', '')), ''),
      v_note.appointment_id,
      'note-review',
      v_fingerprint
    )
    ON CONFLICT (physician_id, source_note_id, proposal_fingerprint)
      WHERE source_note_id IS NOT NULL AND proposal_fingerprint IS NOT NULL
      DO NOTHING
    RETURNING * INTO v_row;

    IF FOUND THEN
      v_created := v_created || jsonb_build_object(
        'id', v_row.id,
        'title', v_row.title,
        'fingerprint', v_row.proposal_fingerprint,
        'due_date', v_row.due_date
      );
    ELSE
      -- Already created from this note. Reported rather than silently dropped:
      -- a clinician who selected six and got four needs to know which two were
      -- already there, and why.
      v_duplicates := v_duplicates || to_jsonb(v_fingerprint);
    END IF;
  END LOOP;

  RETURN public.remember_command(
    'create_note_follow_up_tasks',
    p_idempotency_key,
    jsonb_build_object(
      'created', v_created,
      'already_existed', v_duplicates,
      'note_version', v_note.version,
      'idempotent', false
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_note_follow_up_tasks(uuid, integer, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_note_follow_up_tasks(uuid, integer, jsonb, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- What a note has already produced
-- ---------------------------------------------------------------------------

-- Read through a function rather than a view so the "has the source changed
-- since" comparison is computed where the note version lives, instead of the
-- browser holding both and deciding. The flag is advisory: it says the text
-- this task was justified by has been edited, not that the task is wrong.
-- Returns ONE jsonb array rather than a set of rows. The generic /rpc route
-- (server/src/data/rpc.ts) reads `rows[0]`, so a set-returning function would
-- silently hand back its first row and the screen would show one task out of
-- however many the note produced — a wrong answer that looks like a right one.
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
        'created_at', t.created_at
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

-- ---------------------------------------------------------------------------
-- Reconciling a task whose source moved
-- ---------------------------------------------------------------------------

-- Deliberately narrow. It records that the clinician has looked, and nothing
-- else: it does not cancel the task, complete it, or rewrite it to match the
-- new text. A note being edited says nothing about whether the referral it
-- promised should still be sent, and a system that decided that for itself
-- would be cancelling clinical work on the strength of a typo fix.
CREATE OR REPLACE FUNCTION public.reconcile_task_source(p_task_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_note_version integer;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT n.version INTO v_note_version
    FROM public.tasks t
    JOIN public.patient_notes n ON n.id = t.source_note_id
   WHERE t.id = p_task_id AND t.physician_id = v_actor;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'task not found' USING ERRCODE = '42501';
  END IF;

  -- The version is moved forward, not the flag cleared, so a LATER edit
  -- raises it again. Clearing a boolean would mark the task reconciled
  -- against every future version of the note as well as this one.
  UPDATE public.tasks
     SET source_note_version = v_note_version,
         source_reconciled_at = now()
   WHERE id = p_task_id AND physician_id = v_actor;

  RETURN jsonb_build_object('task_id', p_task_id, 'source_note_version', v_note_version);
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_task_source(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reconcile_task_source(uuid) TO authenticated;
