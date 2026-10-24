-- Post-visit clinician dictation, kept as its own record.
--
-- A clinician remembers the examination finding they did not say aloud, or the
-- result that arrived after the patient left. Until now the choices were to
-- retype the note by hand or to re-record — and re-recording replaces the
-- transcript of a consultation that has already happened, losing the encounter
-- to gain a sentence.
--
-- WHY NOT APPEND TO patient_notes.transcript
--
-- Because it is a transcript. It is what was said in the room, and a column
-- that blends that with something dictated an hour later, with no way to tell
-- the two apart, is no longer a transcript of anything — it is a pile of text
-- that a grounding check would happily cite as though the patient had said it.
-- Every supplement therefore carries its own author and timestamp and stays
-- separable forever.
--
-- KIND IS LOAD-BEARING, NOT A LABEL
--
-- Dictation after a visit is two different things wearing the same voice:
-- "chest is clear, no added sounds" is a clinical fact, and "move the
-- differential into the plan" is an instruction about the document. Only
-- 'finding' rows are ever composed into the sources a note is checked and
-- refined against. Admitting an instruction as a source would let "say the
-- chest was clear" become evidence that the chest was clear, and the grounding
-- check would then confirm the note against the request to write it.
--
-- The value is the clinician's own choice, made in the dialog. The client
-- guesses a default and never decides.

CREATE TABLE IF NOT EXISTS public.note_supplements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id uuid NOT NULL REFERENCES public.patient_notes(id) ON DELETE CASCADE,
  -- Denormalised from the note on purpose: the trigger below holds the two
  -- equal, and the disclosure audit and every read path can then name the
  -- patient without a join.
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  body text NOT NULL,
  kind text NOT NULL,
  -- The heading it was aimed at. NULL means the note as a whole. Deliberately
  -- free text and not a foreign key, for the same reason a template's headings
  -- are: they live in a jsonb column and a section can be renamed.
  target_section text,
  -- Set when the clinician accepted the resulting change. A supplement that was
  -- recorded and then cancelled stays as a NULL here rather than disappearing,
  -- so "I dictated that and it did not take" is answerable.
  applied_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT note_supplements_body_present CHECK (length(btrim(body)) >= 1),
  CONSTRAINT note_supplements_kind_known CHECK (kind IN ('finding', 'instruction'))
);

COMMENT ON TABLE public.note_supplements IS
  'Clinician dictation added to a draft note after the visit. Separate from patient_notes.transcript, which stays the record of what was said in the room.';

COMMENT ON COLUMN public.note_supplements.kind IS
  'finding = a clinical fact, composed into the sources the note is checked against. instruction = an edit to the document, never treated as evidence.';

COMMENT ON COLUMN public.note_supplements.applied_at IS
  'When the clinician accepted the change. NULL means recorded but not accepted; those are never composed into sources.';

CREATE INDEX IF NOT EXISTS note_supplements_note_id_created_at_idx
  ON public.note_supplements (note_id, created_at);

/**
 * A supplement belongs to the same patient as the note it supplements.
 *
 * The wrong-patient case this closes: a dictation captured while one chart was
 * open and written against a note belonging to somebody else. Nothing in the
 * client can be trusted to prevent that — a stale prop, a re-render mid-save,
 * or a second tab is enough — so it is refused here, where every path goes.
 *
 * Mirrors enforce_encounter_patient_identity, which holds the same invariant
 * one level up between a note and its appointment. Kept as its own function
 * rather than folded into that one because the relationship is different:
 * this compares a supplement to its note, not a note to a visit.
 */
CREATE OR REPLACE FUNCTION public.enforce_note_supplement_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_note_patient uuid;
BEGIN
  SELECT patient_id INTO v_note_patient
    FROM public.patient_notes
   WHERE id = NEW.note_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'encounter_identity: no note %', NEW.note_id
      USING ERRCODE = '22023';
  END IF;

  IF v_note_patient IS DISTINCT FROM NEW.patient_id THEN
    RAISE EXCEPTION
      'encounter_identity: this dictation is for patient %, but the note belongs to patient %',
      NEW.patient_id, v_note_patient
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS note_supplements_identity ON public.note_supplements;
CREATE TRIGGER note_supplements_identity
  BEFORE INSERT OR UPDATE ON public.note_supplements
  FOR EACH ROW EXECUTE FUNCTION public.enforce_note_supplement_identity();

/**
 * A signed note takes addenda, not supplements.
 *
 * add_note_addendum already refuses anything but a signed note, and
 * enforce_patient_note_integrity already refuses to change signed text. This is
 * the third side of the same rule: dictation is a way of editing a draft, and
 * once a note is signed the only lawful way to add to it is the addendum
 * workflow, which records a reason and leaves the signed text intact.
 *
 * Refused in the database rather than hidden in the UI, because a hidden button
 * is not a control.
 */
CREATE OR REPLACE FUNCTION public.refuse_supplement_on_signed_note()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_signed_at timestamptz;
  v_status text;
BEGIN
  SELECT signed_at, status INTO v_signed_at, v_status
    FROM public.patient_notes
   WHERE id = NEW.note_id;

  IF v_signed_at IS NOT NULL OR v_status = 'approved' THEN
    RAISE EXCEPTION
      'this note is signed; add an addendum instead of dictating into it'
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS note_supplements_draft_only ON public.note_supplements;
CREATE TRIGGER note_supplements_draft_only
  BEFORE INSERT ON public.note_supplements
  FOR EACH ROW EXECUTE FUNCTION public.refuse_supplement_on_signed_note();

GRANT SELECT, INSERT, UPDATE ON public.note_supplements TO authenticated;
GRANT ALL ON public.note_supplements TO service_role;

ALTER TABLE public.note_supplements ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view supplements on their own notes"
  ON public.note_supplements FOR SELECT TO authenticated
  USING (physician_id = auth.uid()
     OR EXISTS (SELECT 1 FROM public.patient_notes n
                 WHERE n.id = note_supplements.note_id AND n.physician_id = auth.uid()));

CREATE POLICY "Physicians can dictate onto their own notes"
  ON public.note_supplements FOR INSERT TO authenticated
  WITH CHECK (physician_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.patient_notes n
                 WHERE n.id = note_supplements.note_id AND n.physician_id = auth.uid()));

-- UPDATE exists only to stamp applied_at when the clinician accepts. The body
-- and the kind are what the clinician said and how they classified it; letting
-- those change after the fact would make the stored source disagree with the
-- note that was built from it.
CREATE POLICY "Physicians can mark their own supplements applied"
  ON public.note_supplements FOR UPDATE TO authenticated
  USING (physician_id = auth.uid())
  WITH CHECK (physician_id = auth.uid());

CREATE OR REPLACE FUNCTION public.freeze_supplement_content()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.note_id IS DISTINCT FROM OLD.note_id
     OR NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
    RAISE EXCEPTION 'a supplement is what was dictated; only applied_at may change'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS note_supplements_immutable ON public.note_supplements;
CREATE TRIGGER note_supplements_immutable
  BEFORE UPDATE ON public.note_supplements
  FOR EACH ROW EXECUTE FUNCTION public.freeze_supplement_content();
