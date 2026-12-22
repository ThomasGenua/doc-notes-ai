-- Deleting an old recording no longer edits the signed note it belongs to.
--
-- The retention purge clears a note's audio_path once its period has passed. On
-- a signed note that was let through, rightly, because none of the signed text
-- moves — and then counted as an edit: the version went up and a revision
-- marked "save" was added after the signature. So a note signed in March showed
-- a change in June that nobody made, and the follow-up promises already dealt
-- with came back to be reviewed, because each review is tied to the version of
-- the note it was made on.
--
-- Both functions are the ones already in force (0026 and
-- 20260824160000_record-integrity) with one case added to each. What a signed
-- note refuses is unchanged, and every refusal is still checked first. Only
-- removal is excepted: attaching a different recording is still a new version.

CREATE OR REPLACE FUNCTION public.enforce_patient_note_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_signed boolean;
  v_hash text;
  v_reparent boolean := false;
  v_probe public.patient_notes;
  v_probe_hash text;
  -- What differs when all that happened is that the recording was removed.
  v_recording text[] := ARRAY['audio_path', 'audio_duration_seconds', 'updated_at', 'version', 'content_hash'];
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
    -- The merge exception: only patient_id differs, and only for the pair
    -- being merged. version and content_hash are the bookkeeping this trigger
    -- has just written itself.
    IF NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
      v_reparent := public.patient_merge_reparents_only(
        to_jsonb(OLD), to_jsonb(NEW), ARRAY['updated_at', 'version', 'content_hash']
      );
    END IF;

    v_probe := NEW;
    IF v_reparent THEN
      v_probe.patient_id := OLD.patient_id;
    END IF;
    v_probe_hash := public.patient_note_content_hash(v_probe);

    IF v_probe_hash IS DISTINCT FROM public.patient_note_content_hash(OLD)
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.signed_at IS DISTINCT FROM OLD.signed_at
       OR NEW.signed_by IS DISTINCT FROM OLD.signed_by
       OR NEW.physician_id IS DISTINCT FROM OLD.physician_id
       OR (NEW.patient_id IS DISTINCT FROM OLD.patient_id AND NOT v_reparent)
       OR NEW.appointment_id IS DISTINCT FROM OLD.appointment_id THEN
      RAISE EXCEPTION 'signed notes cannot be changed'
        USING ERRCODE = '42501';
    END IF;
    NEW.signed_at := OLD.signed_at;
    NEW.signed_by := OLD.signed_by;
    NEW.content_hash := OLD.content_hash;
    NEW.status := OLD.status;
    -- The recording reaching the end of its retention period is not a change to
    -- what was signed. Everything above has already been checked; this only
    -- decides whether to call it a new version.
    IF OLD.audio_path IS NOT NULL AND NEW.audio_path IS NULL
       AND (to_jsonb(NEW) - v_recording) = (to_jsonb(OLD) - v_recording) THEN
      NEW.version := OLD.version;
    END IF;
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

CREATE OR REPLACE FUNCTION public.snapshot_patient_note_revision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_action text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_action := CASE WHEN NEW.status = 'approved' THEN 'sign' ELSE 'save' END;
    INSERT INTO public.note_revisions (note_id, physician_id, version, action, snapshot)
    VALUES (NEW.id, NEW.physician_id, NEW.version, v_action, to_jsonb(NEW));
    RETURN NEW;
  END IF;

  -- Same version, so nothing about the note changed: its recording was removed
  -- (enforce_patient_note_integrity). The audit log records that.
  IF NEW.version = OLD.version THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved' THEN
    v_action := 'sign';
  ELSE
    v_action := 'save';
  END IF;
  INSERT INTO public.note_revisions (note_id, physician_id, version, action, snapshot)
  VALUES (NEW.id, NEW.physician_id, NEW.version, v_action, to_jsonb(NEW));
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.snapshot_patient_note_revision() FROM PUBLIC;
