-- Historical audit payloads contained raw working transcripts (also inside
-- revision snapshots). Redact those fields, then explicitly record a rebaseline
-- using the existing append-order digest. Never change clinical text, seq, actor,
-- event time, or event identity. Transactional and idempotent; no permanent bypass.
LOCK TABLE public.audit_logs IN ACCESS EXCLUSIVE MODE;
ALTER TABLE public.audit_logs DISABLE TRIGGER audit_logs_no_update;
DO $$
DECLARE
  r record;
  v_owners uuid[];
  v_last_hash text := '';
  v_owner uuid;
  v_hash text;
  v_rows bigint := 0;
  v_broken bigint;
  v_forked bigint;
  v_streams jsonb;
BEGIN
  SELECT array_agg(DISTINCT physician_id) INTO v_owners FROM public.audit_logs
   WHERE table_name IN ('patient_notes', 'note_revisions', 'note_drafts')
     AND (old_values IS DISTINCT FROM public.without_working_transcripts(old_values)
       OR new_values IS DISTINCT FROM public.without_working_transcripts(new_values));
  IF v_owners IS NULL THEN RETURN; END IF;

  SELECT COALESCE(sum(broken_links), 0), COALESCE(sum(forked_rows), 0), jsonb_agg(to_jsonb(c))
    INTO v_broken, v_forked, v_streams
    FROM public.verify_audit_chain() c WHERE physician_id = ANY(v_owners);
  -- Do not mask pre-existing damage as a retention cleanup.
  IF v_broken <> 0 OR v_forked <> 0 OR EXISTS (
    SELECT 1 FROM public.audit_logs r WHERE physician_id = ANY(v_owners)
      AND row_hash IS DISTINCT FROM encode(digest(
        prev_hash || seq::text || id::text || physician_id::text || COALESCE(actor_id::text,'') || action ||
        table_name || COALESCE(record_id::text,'') || COALESCE(patient_id::text,'') || COALESCE(old_values::text,'') ||
        COALESCE(new_values::text,'') || created_at::text, 'sha256'), 'hex')
  ) THEN
    RAISE EXCEPTION 'audit chain must be repaired before transcript redaction';
  END IF;

  UPDATE public.audit_logs
     SET old_values = public.without_working_transcripts(old_values),
         new_values = public.without_working_transcripts(new_values)
   WHERE physician_id = ANY(v_owners)
     AND table_name IN ('patient_notes', 'note_revisions', 'note_drafts');

  FOR r IN SELECT * FROM public.audit_logs WHERE physician_id = ANY(v_owners) ORDER BY physician_id, seq LOOP
    IF v_owner IS DISTINCT FROM r.physician_id THEN
      v_owner := r.physician_id;
      v_last_hash := '';
    END IF;
    v_hash := encode(digest(
      v_last_hash || r.seq::text || r.id::text || r.physician_id::text ||
      COALESCE(r.actor_id::text,'') || r.action ||
      r.table_name || COALESCE(r.record_id::text,'') ||
      COALESCE(r.patient_id::text,'') || COALESCE(r.old_values::text,'') ||
      COALESCE(r.new_values::text,'') || r.created_at::text, 'sha256'), 'hex');
    UPDATE public.audit_logs SET prev_hash = v_last_hash, row_hash = v_hash WHERE id = r.id;
    v_last_hash := v_hash;
    v_rows := v_rows + 1;
  END LOOP;
  INSERT INTO public.audit_chain_rebaselines
    (migration, reason, rows_rehashed, streams_rehashed, broken_links_before, forked_rows_before, streams_affected)
  VALUES ('0015_remove_legacy_audit_transcripts',
    'Removed only raw transcript and transcript_turns fields from historical note and revision audit payloads to enforce working-transcript retention. Rehashed affected streams in unchanged seq order; event identity, clinical note text and timestamps are preserved.',
    v_rows, cardinality(v_owners), v_broken, v_forked, v_streams);
END $$;
ALTER TABLE public.audit_logs ENABLE TRIGGER audit_logs_no_update;
