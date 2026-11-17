-- Working transcripts are not the signed clinical record. BEFORE trigger
-- ordering is alphabetical: aaa_* runs before enforce_patient_note_integrity.
ALTER TABLE public.patient_notes
  ADD COLUMN IF NOT EXISTS ai_consent_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_consent_notice_version text;

CREATE OR REPLACE FUNCTION public.enforce_scribe_retention_and_consent()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  -- ai_draft is V1's existing scribe provenance. Do not block manual notes or
  -- retrospective saves/signing of legacy drafts with no recorded consent.
  IF NEW.ai_draft IS NOT NULL AND
     (TG_OP = 'INSERT' OR OLD.ai_draft IS NULL) AND
     (NEW.ai_consent_confirmed_at IS NULL OR
      NULLIF(btrim(NEW.ai_consent_notice_version), '') IS NULL) THEN
    RAISE EXCEPTION 'AI scribe notes require encounter consent confirmation and notice version'
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.ai_consent_confirmed_at IS NOT NULL AND
     (NEW.ai_consent_confirmed_at IS DISTINCT FROM OLD.ai_consent_confirmed_at OR
      NEW.ai_consent_notice_version IS DISTINCT FROM OLD.ai_consent_notice_version) THEN
    RAISE EXCEPTION 'encounter consent confirmation cannot be changed' USING ERRCODE = '42501';
  END IF;
  IF NEW.status = 'approved' OR NEW.signed_at IS NOT NULL OR
     NEW.created_at < now() - interval '48 hours' THEN
    NEW.transcript := NULL;
    NEW.transcript_turns := NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.enforce_scribe_retention_and_consent() FROM PUBLIC;
DROP TRIGGER IF EXISTS aaa_scribe_retention_and_consent ON public.patient_notes;
CREATE TRIGGER aaa_scribe_retention_and_consent BEFORE INSERT OR UPDATE ON public.patient_notes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_scribe_retention_and_consent();

CREATE OR REPLACE FUNCTION public.enforce_patient_note_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_signed boolean;
  v_hash text;
  v_comparable public.patient_notes;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (OLD.signed_at IS NOT NULL OR OLD.status = 'approved')
       AND NOT public.destructive_purge_allowed() THEN
      RAISE EXCEPTION 'signed notes cannot be deleted'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  v_hash := public.patient_note_content_hash(NEW);
  NEW.content_hash := v_hash;

  IF TG_OP = 'INSERT' THEN
    IF NEW.version IS NULL OR NEW.version < 1 THEN
      NEW.version := 1;
    END IF;
    IF NEW.status = 'approved' THEN
      NEW.signed_at := COALESCE(NEW.signed_at, now());
      NEW.signed_by := COALESCE(NEW.signed_by, auth.uid(), NEW.physician_id);
    END IF;
    RETURN NEW;
  END IF;

  -- Optimistic concurrency: the client must send the version it loaded.
  -- An UPDATE that omits version keeps OLD.version, which matches and bumps.
  -- An UPDATE that sends a stale number is a conflict.
  IF NEW.version IS DISTINCT FROM OLD.version THEN
    RAISE EXCEPTION 'note version conflict'
      USING ERRCODE = '40001';
  END IF;
  NEW.version := OLD.version + 1;

  v_signed := OLD.signed_at IS NOT NULL OR OLD.status = 'approved';

  IF v_signed THEN
    -- Retention may only remove the two working transcript fields. Compare
    -- every original clinical field with the same removal applied to OLD.
    v_comparable := OLD;
    IF NEW.transcript IS NULL AND NEW.transcript_turns IS NULL THEN
      v_comparable.transcript := NULL;
      v_comparable.transcript_turns := NULL;
    END IF;
    IF v_hash IS DISTINCT FROM public.patient_note_content_hash(v_comparable)
       OR NEW.ai_consent_confirmed_at IS DISTINCT FROM OLD.ai_consent_confirmed_at
       OR NEW.ai_consent_notice_version IS DISTINCT FROM OLD.ai_consent_notice_version
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.signed_at IS DISTINCT FROM OLD.signed_at
       OR NEW.signed_by IS DISTINCT FROM OLD.signed_by
       OR NEW.physician_id IS DISTINCT FROM OLD.physician_id
       OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
       OR NEW.appointment_id IS DISTINCT FROM OLD.appointment_id THEN
      RAISE EXCEPTION 'signed notes cannot be changed'
        USING ERRCODE = '42501';
    END IF;
    NEW.signed_at := OLD.signed_at;
    NEW.signed_by := OLD.signed_by;
    NEW.content_hash := v_hash;
    NEW.status := OLD.status;
    RETURN NEW;
  END IF;

  IF NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved' THEN
    NEW.signed_at := now();
    NEW.signed_by := COALESCE(auth.uid(), NEW.physician_id);
    NEW.content_hash := v_hash;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_patient_note_integrity() FROM PUBLIC;


-- Revisions must not make permanent copies of working transcripts.
CREATE OR REPLACE FUNCTION public.omit_revision_transcript()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.snapshot := NEW.snapshot - 'transcript' - 'transcript_turns';
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS aaa_omit_revision_transcript ON public.note_revisions;
CREATE TRIGGER aaa_omit_revision_transcript BEFORE INSERT OR UPDATE ON public.note_revisions
  FOR EACH ROW EXECUTE FUNCTION public.omit_revision_transcript();

CREATE OR REPLACE FUNCTION public.without_working_transcripts(value jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT (value - 'transcript' - 'transcript_turns') #- '{snapshot,transcript}' #- '{snapshot,transcript_turns}';
$$;
CREATE OR REPLACE FUNCTION public.omit_audit_transcript()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.table_name IN ('patient_notes', 'note_revisions', 'note_drafts') THEN
    NEW.old_values := public.without_working_transcripts(NEW.old_values);
    NEW.new_values := public.without_working_transcripts(NEW.new_values);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS aaa_omit_audit_transcript ON public.audit_logs;
CREATE TRIGGER aaa_omit_audit_transcript BEFORE INSERT ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.omit_audit_transcript();

-- Autosave is another working copy. Signed/expired notes must not recover it.
CREATE OR REPLACE FUNCTION public.enforce_draft_transcript_retention()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.patient_notes n WHERE n.id = NEW.note_id
      AND (n.status = 'approved' OR n.signed_at IS NOT NULL OR n.created_at < now() - interval '48 hours')) THEN
    NEW.transcript := NULL;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS aaa_draft_transcript_retention ON public.note_drafts;
CREATE TRIGGER aaa_draft_transcript_retention BEFORE INSERT OR UPDATE ON public.note_drafts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_draft_transcript_retention();

CREATE OR REPLACE FUNCTION public.clear_signed_draft_transcript()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'approved' OR NEW.signed_at IS NOT NULL THEN
    UPDATE public.note_drafts SET transcript = NULL WHERE note_id = NEW.id AND transcript IS NOT NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.clear_signed_draft_transcript() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enforce_draft_transcript_retention() FROM PUBLIC;
DROP TRIGGER IF EXISTS clear_signed_draft_transcript ON public.patient_notes;
CREATE TRIGGER clear_signed_draft_transcript AFTER INSERT OR UPDATE ON public.patient_notes
  FOR EACH ROW EXECUTE FUNCTION public.clear_signed_draft_transcript();

-- Applies the policy to existing final notes too, without bypassing integrity.
UPDATE public.patient_notes SET transcript = NULL, transcript_turns = NULL
 WHERE (status = 'approved' OR signed_at IS NOT NULL OR created_at < now() - interval '48 hours')
   AND (transcript IS NOT NULL OR transcript_turns IS NOT NULL);
UPDATE public.note_revisions SET snapshot = public.without_working_transcripts(snapshot)
 WHERE snapshot ? 'transcript' OR snapshot ? 'transcript_turns';
UPDATE public.note_drafts d SET transcript = NULL FROM public.patient_notes n
 WHERE n.id = d.note_id AND d.transcript IS NOT NULL
   AND (n.status = 'approved' OR n.signed_at IS NOT NULL OR n.created_at < now() - interval '48 hours');
