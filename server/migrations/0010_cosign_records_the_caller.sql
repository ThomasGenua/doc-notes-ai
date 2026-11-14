-- A co-signature is recorded by the person who makes it, in their own name.
--
-- Ported unchanged from main's server/migrations/0029_cosign_records_the_caller.sql.
-- Live's cosign_note (database/migrations/20260824160000_record-integrity.sql)
-- had the same body and the same INSERT policy as main had before that fix.
--
-- WHAT WAS WRONG
--
-- cosign_note(p_note_id, p_cosigner_id) took an optional co-signer id and
-- recorded whatever it was given. The only id it checked was a NULL one: it
-- refused the author when p_cosigner_id was omitted, and accepted any uuid at
-- all when it was supplied — no foreign key, no relationship to the caller. So
-- one physician could record a co-signature "by" another, and the author could
-- co-sign their own note by naming themselves. A blank field in the form failed
-- with "the author cannot co-sign their own note" even for a genuine second
-- physician, because the id was then NULL and the fallback was the caller.
--
-- The INSERT policy on note_cosignatures repeated the mistake: it checked only
-- attested_by = auth.uid(), so the same forged row could be written straight
-- into the table, for any note, with any physician_id.
--
-- WHAT IT DOES NOW
--
--   * The co-signer is always the caller. p_cosigner_id is kept in the
--     signature so no caller breaks, but it is only ever allowed to be NULL or
--     the caller's own id; anything else is refused, before the note is read.
--   * The author of a note can never co-sign it, whether or not they pass an id.
--   * The policy requires the row to be in the writer's own name, on a signed
--     note they can see and did not write.
--
-- In the pilot no second physician can open a note at all (row-level security
-- limits a note to its author), so no co-signature can be recorded and the
-- screen no longer offers the form. The policy is written so that if a covering
-- clinician's read access is ever added, co-signing works for them and only
-- them.
--
-- Rows already in note_cosignatures are not touched, and neither are their
-- SELECT policy or the table's other grants: history stays as it was recorded.
-- Nothing here changes what a signed note or an addendum can do.

CREATE OR REPLACE FUNCTION public.cosign_note(p_note_id uuid, p_cosigner_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_note public.patient_notes;
  v_row public.note_cosignatures;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  -- Before anything is read: this is a statement about who is speaking, not
  -- about the note, and it should not depend on whether the note is visible.
  IF p_cosigner_id IS NOT NULL AND p_cosigner_id IS DISTINCT FROM v_actor THEN
    RAISE EXCEPTION 'a co-signature can only be recorded in your own name'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_note FROM public.patient_notes WHERE id = p_note_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'note not found' USING ERRCODE = '22023';
  END IF;
  IF v_note.signed_at IS NULL AND v_note.status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'only signed notes can be co-signed' USING ERRCODE = '22023';
  END IF;
  IF v_note.physician_id = v_actor THEN
    RAISE EXCEPTION 'the author cannot co-sign their own note'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.note_cosignatures (note_id, physician_id, attested_by)
  VALUES (p_note_id, v_actor, v_actor)
  ON CONFLICT (note_id, physician_id) DO NOTHING
  RETURNING * INTO v_row;

  IF v_row.id IS NULL THEN
    SELECT * INTO v_row FROM public.note_cosignatures
     WHERE note_id = p_note_id AND physician_id = v_actor;
  ELSE
    INSERT INTO public.note_revisions (note_id, physician_id, version, action, snapshot)
    VALUES (
      p_note_id, v_actor, v_note.version, 'cosign',
      jsonb_build_object('cosigner_id', v_actor, 'attested_by', v_actor)
    );
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.cosign_note(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cosign_note(uuid, uuid) TO authenticated;

COMMENT ON FUNCTION public.cosign_note(uuid, uuid) IS
  'Records the caller''s co-signature on a signed note they did not write. p_cosigner_id must be NULL or the caller; it exists only for signature compatibility.';

DROP POLICY IF EXISTS "Physicians can insert cosignatures" ON public.note_cosignatures;
CREATE POLICY "Physicians can insert cosignatures"
  ON public.note_cosignatures FOR INSERT TO authenticated
  WITH CHECK (
    physician_id = auth.uid()
    AND attested_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.patient_notes n
       WHERE n.id = note_cosignatures.note_id
         AND n.physician_id <> auth.uid()
         AND (n.signed_at IS NOT NULL OR n.status = 'approved')
    )
  );
