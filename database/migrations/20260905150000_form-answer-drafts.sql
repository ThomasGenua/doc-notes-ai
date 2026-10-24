-- Drafting form answers from a chart: the draft, and what it must remember.
--
-- A clinician fills the same forms repeatedly from records they have already
-- written. This holds the working state of one such form while they review it,
-- and enough about how it was produced that an approved document can be
-- reproduced later and defended.
--
-- WHY THE TEMPLATE IS SNAPSHOT, NOT REFERENCED
--
-- `custom_forms.fields` is editable. A clinician who adds a question, renames a
-- field or changes a set of options is doing something ordinary, and it must
-- not reach backwards into a form somebody already approved: the approval was
-- of a specific document with specific questions, and re-rendering it against a
-- newer shape would produce an artifact nobody approved while still carrying
-- the approval. So the template's fields are copied into the draft at creation
-- and the draft answers that copy forever.
--
-- The live template is still referenced, so the screen can say "this template
-- has changed since you started" — which is information the clinician wants,
-- and is a different thing from silently adopting the change.

CREATE TABLE IF NOT EXISTS public.form_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- The template it was started from. Nullable so a draft survives the template
  -- being archived; template_snapshot is what actually drives rendering.
  form_id uuid REFERENCES public.custom_forms(id) ON DELETE SET NULL,
  template_name text NOT NULL,
  template_version integer NOT NULL,
  -- The fields exactly as they were when this draft was created.
  template_snapshot jsonb NOT NULL,
  -- Which records the clinician chose, with the version each was at when it was
  -- read. A source that has moved since is detectable rather than assumed
  -- unchanged.
  selected_sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Field id -> answer, carrying state, value, the original proposal, evidence,
  -- any conflict, and the per-answer approval stamp.
  answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft',
  approved_at timestamptz,
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  -- Optimistic concurrency, exactly as patient_notes does it: the client sends
  -- the version it loaded, and a stale write is refused rather than merged.
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT form_drafts_status_known CHECK (status IN ('draft', 'approved')),
  CONSTRAINT form_drafts_template_version_positive CHECK (template_version >= 1),
  CONSTRAINT form_drafts_approved_has_stamp
    CHECK ((status = 'approved') = (approved_at IS NOT NULL))
);

COMMENT ON TABLE public.form_drafts IS
  'Working state of a form being drafted from a patient chart, including the template as it was when the draft began.';

COMMENT ON COLUMN public.form_drafts.template_snapshot IS
  'The template fields copied at creation. An approved document must stay reproducible even after the live template changes.';

COMMENT ON COLUMN public.form_drafts.selected_sources IS
  'The records chosen, each with the version it was read at, so a source that changed during review is detectable.';

CREATE INDEX IF NOT EXISTS form_drafts_physician_updated_idx
  ON public.form_drafts (physician_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS form_drafts_patient_idx
  ON public.form_drafts (patient_id, created_at DESC);

/**
 * Optimistic concurrency and the approval stamp.
 *
 * Mirrors enforce_patient_note_integrity. The client sends the version it
 * loaded; a write carrying a stale number is a conflict rather than a merge,
 * because two tabs answering the same form would otherwise silently overwrite
 * each other one field at a time.
 */
CREATE OR REPLACE FUNCTION public.enforce_form_draft_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version IS NULL OR NEW.version < 1 THEN
      NEW.version := 1;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.version IS DISTINCT FROM OLD.version THEN
    RAISE EXCEPTION 'form draft version conflict'
      USING ERRCODE = '40001',
            HINT = 'Reload the draft; someone else has changed it since you loaded it.';
  END IF;

  NEW.version := OLD.version + 1;
  NEW.updated_at := now();

  -- The patient a draft is for does not change. Moving one between charts
  -- would carry its answers and its evidence to a different person.
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
    RAISE EXCEPTION 'a form draft cannot be moved to another patient'
      USING ERRCODE = '22023';
  END IF;

  -- Nor does the shape it was answering.
  IF NEW.template_snapshot IS DISTINCT FROM OLD.template_snapshot
     OR NEW.template_version IS DISTINCT FROM OLD.template_version THEN
    RAISE EXCEPTION 'a form draft answers the template it was started from'
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS form_drafts_integrity ON public.form_drafts;
CREATE TRIGGER form_drafts_integrity
  BEFORE INSERT OR UPDATE ON public.form_drafts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_form_draft_integrity();

/**
 * Every artifact that was actually produced.
 *
 * Separate from any notion of delivery, and deliberately so. Downloading a PDF
 * is not sending it, not submitting it, and not filing it in an EMR — the
 * handoff ledger in emr_handoffs records that claim for notes, and nothing here
 * may imply it. This table answers one question: what document was generated,
 * from which version of which draft.
 *
 * `answers_snapshot` is what makes an export reproducible. The draft moves on;
 * the exported artifact must remain exactly what was approved.
 */
CREATE TABLE IF NOT EXISTS public.form_draft_exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id uuid NOT NULL REFERENCES public.form_drafts(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- The draft version this artifact was produced from.
  draft_version integer NOT NULL,
  format text NOT NULL,
  -- The approved answers as they stood. Not a pointer to the draft, a copy.
  answers_snapshot jsonb NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT form_draft_exports_format_known CHECK (format IN ('pdf', 'text'))
);

COMMENT ON TABLE public.form_draft_exports IS
  'Artifacts generated from a form draft. Generation only — this says nothing about whether a document was sent, submitted or filed.';

CREATE INDEX IF NOT EXISTS form_draft_exports_draft_idx
  ON public.form_draft_exports (draft_id, generated_at DESC);

GRANT SELECT, INSERT, UPDATE ON public.form_drafts TO authenticated;
GRANT SELECT, INSERT ON public.form_draft_exports TO authenticated;
GRANT ALL ON public.form_drafts TO service_role;
GRANT ALL ON public.form_draft_exports TO service_role;

ALTER TABLE public.form_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.form_draft_exports ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians see their own form drafts"
  ON public.form_drafts FOR SELECT TO authenticated
  USING (physician_id = auth.uid());

CREATE POLICY "Physicians create form drafts for their own patients"
  ON public.form_drafts FOR INSERT TO authenticated
  WITH CHECK (physician_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.patients p
                 WHERE p.id = form_drafts.patient_id AND p.physician_id = auth.uid()));

CREATE POLICY "Physicians update their own form drafts"
  ON public.form_drafts FOR UPDATE TO authenticated
  USING (physician_id = auth.uid())
  WITH CHECK (physician_id = auth.uid());

CREATE POLICY "Physicians see their own export records"
  ON public.form_draft_exports FOR SELECT TO authenticated
  USING (physician_id = auth.uid());

CREATE POLICY "Physicians record their own exports"
  ON public.form_draft_exports FOR INSERT TO authenticated
  WITH CHECK (physician_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.form_drafts d
                 WHERE d.id = form_draft_exports.draft_id AND d.physician_id = auth.uid()));

-- An export record describes an artifact that was handed over. Nothing about it
-- may be rewritten afterwards, or the record would stop being evidence of what
-- was produced. `authenticated` has no UPDATE grant either; this is the second
-- line, for anything running as a role that does.
--
-- UPDATE only, deliberately. A BEFORE DELETE trigger that raises would make the
-- parent undeletable: patient deletion cascades to the draft and on to here,
-- and an unconditional refusal in this path would block the sanctioned
-- destructive purge — a retention rule defeated by an audit record, which is
-- the wrong way round. Deletion is controlled by the cascade and by the authz
-- registry, which exposes no delete for this table.
CREATE OR REPLACE FUNCTION public.freeze_form_draft_export()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'an export record is immutable' USING ERRCODE = '22023';
END;
$$;

DROP TRIGGER IF EXISTS form_draft_exports_immutable ON public.form_draft_exports;
CREATE TRIGGER form_draft_exports_immutable
  BEFORE UPDATE ON public.form_draft_exports
  FOR EACH ROW EXECUTE FUNCTION public.freeze_form_draft_export();
