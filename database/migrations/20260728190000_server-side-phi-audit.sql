-- Moves PHI write-auditing from the browser into the database.
--
-- Until now audit_logs was written only by useAuditLog() in the client, so a
-- row appeared only where a component happened to call it. Anything reaching
-- the data another way — PostgREST directly with a valid JWT, an edge function,
-- pg_cron — left no trace. PHIPA s.10(1) and Alberta's HIA expect a record of
-- access to personal health information, and a voluntary client-side log is not
-- that.
--
-- After this migration every INSERT/UPDATE/DELETE on a PHI table writes an
-- audit row from inside the transaction, whatever the caller. The audit insert
-- is not best-effort: if it fails the triggering write fails with it, because a
-- silent gap in an audit trail is worse than a failed write.
--
-- Reads are NOT covered here — PostgreSQL cannot fire a trigger on SELECT. The
-- client continues to log 'view' actions best-effort. Complete read capture
-- needs pgaudit at the instance level; see the PR description.

-- ---------------------------------------------------------------------------
-- 1. Separate "whose record is this" from "who touched it"
-- ---------------------------------------------------------------------------
-- audit_logs.physician_id doubles as the RLS key ("Physicians can view their
-- own audit logs"), so it has to stay the custodian of the record. That is not
-- always the actor: a portal patient inserting a payment, or a cron job acting
-- with no session, are both legitimate writers. Recording the actor separately
-- keeps the physician's audit stream complete instead of scattering rows into
-- streams nobody reviews.

ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS actor_id UUID;

COMMENT ON COLUMN public.audit_logs.physician_id IS
  'Custodian whose record was touched. Also the RLS key for this table.';
COMMENT ON COLUMN public.audit_logs.actor_id IS
  'Authenticated user who performed the action; NULL for system/cron writes.';

-- ---------------------------------------------------------------------------
-- 2. Per-physician hash chain
-- ---------------------------------------------------------------------------
-- The original chain was global and read the tail with a plain SELECT. Two
-- problems, both of which get worse the moment triggers start writing rows:
--
--   a. Concurrent inserts read the same tail and fork the chain, so verification
--      fails on ordinary parallel traffic rather than on tampering.
--   b. AuditIntegrityBadge verifies the chain from rows the caller can SELECT,
--      which RLS limits to their own. Against a global chain a physician sees
--      only their slice, and every prev_hash points at a row they cannot read —
--      so the badge reports "broken" on any deployment with more than one
--      physician.
--
-- Chaining per physician fixes both: it matches the RLS boundary the badge
-- verifies against, and it confines lock contention to one physician's stream.
-- Tamper-evidence is unchanged — altering or removing a row still breaks that
-- physician's chain.

CREATE OR REPLACE FUNCTION public.audit_logs_compute_hash()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE last_hash text;
BEGIN
  -- Serialize appends within this physician's chain so concurrent writers
  -- cannot both build on the same tail. Released at transaction end.
  PERFORM pg_advisory_xact_lock(hashtext('audit_chain:' || NEW.physician_id::text)::bigint);

  SELECT row_hash INTO last_hash FROM public.audit_logs
   WHERE physician_id = NEW.physician_id AND row_hash IS NOT NULL
   ORDER BY created_at DESC, id DESC LIMIT 1;

  NEW.prev_hash := COALESCE(last_hash, '');
  NEW.row_hash := encode(digest(
    NEW.prev_hash || NEW.id::text || NEW.physician_id::text ||
    COALESCE(NEW.actor_id::text,'') || NEW.action ||
    NEW.table_name || COALESCE(NEW.record_id::text,'') ||
    COALESCE(NEW.patient_id::text,'') || COALESCE(NEW.old_values::text,'') ||
    COALESCE(NEW.new_values::text,'') || NEW.created_at::text, 'sha256'), 'hex');
  RETURN NEW;
END $$;

-- Re-baseline existing rows onto the per-physician chain and the new digest.
-- Rewriting history hashes is exactly what the append-only triggers exist to
-- prevent, so it is done once, here, in a reviewable migration — running as
-- the migration role, which audit_logs_block_mutations() permits. Row contents
-- are untouched; only prev_hash/row_hash are recomputed.
-- The append-only trigger is disabled explicitly rather than relying on
-- audit_logs_block_mutations()'s current_user allowlist happening to include
-- whichever role applies migrations.
ALTER TABLE public.audit_logs DISABLE TRIGGER audit_logs_no_update;

DO $$
DECLARE r record; last_hash text := ''; cur_phys uuid := NULL; new_hash text;
BEGIN
  FOR r IN
    SELECT * FROM public.audit_logs ORDER BY physician_id, created_at, id
  LOOP
    IF cur_phys IS DISTINCT FROM r.physician_id THEN
      cur_phys := r.physician_id;
      last_hash := '';
    END IF;

    new_hash := encode(digest(
      last_hash || r.id::text || r.physician_id::text ||
      COALESCE(r.actor_id::text,'') || r.action ||
      r.table_name || COALESCE(r.record_id::text,'') ||
      COALESCE(r.patient_id::text,'') || COALESCE(r.old_values::text,'') ||
      COALESCE(r.new_values::text,'') || r.created_at::text, 'sha256'), 'hex');

    UPDATE public.audit_logs
       SET prev_hash = last_hash, row_hash = new_hash
     WHERE id = r.id;

    last_hash := new_hash;
  END LOOP;
END $$;

ALTER TABLE public.audit_logs ENABLE TRIGGER audit_logs_no_update;

CREATE INDEX IF NOT EXISTS idx_audit_logs_chain
  ON public.audit_logs(physician_id, created_at DESC, id DESC);

-- ---------------------------------------------------------------------------
-- 3. Generic PHI change trigger
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER so it can write audit_logs regardless of the caller's RLS,
-- and resolve the owning physician for tables that do not carry physician_id.

CREATE OR REPLACE FUNCTION public.audit_phi_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_row        jsonb;
  v_old        jsonb;
  v_new        jsonb;
  v_patient_id uuid;
  v_owner      uuid;
  v_action     text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_row := to_jsonb(OLD); v_old := v_row; v_new := NULL; v_action := 'delete';
  ELSIF TG_OP = 'UPDATE' THEN
    v_row := to_jsonb(NEW); v_old := to_jsonb(OLD); v_new := v_row; v_action := 'update';
  ELSE
    v_row := to_jsonb(NEW); v_old := NULL; v_new := v_row; v_action := 'create';
  END IF;

  -- public.patients is its own subject; everything else carries patient_id.
  IF TG_TABLE_NAME = 'patients' THEN
    v_patient_id := (v_row->>'id')::uuid;
  ELSE
    v_patient_id := NULLIF(v_row->>'patient_id','')::uuid;
  END IF;

  -- Prefer the row's own custodian. Tables without physician_id (e.g.
  -- patient_payments) resolve through the patient. auth.uid() is the last
  -- resort so a row is never dropped for want of an owner.
  v_owner := NULLIF(v_row->>'physician_id','')::uuid;
  IF v_owner IS NULL AND v_patient_id IS NOT NULL THEN
    SELECT p.physician_id INTO v_owner FROM public.patients p WHERE p.id = v_patient_id;
  END IF;
  v_owner := COALESCE(v_owner, auth.uid());

  -- physician_id is NOT NULL; with no resolvable custodian there is no stream
  -- to file this under. Refuse the write rather than record it somewhere wrong.
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'audit_phi_change: cannot resolve owning physician for %.% (%)',
      TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP;
  END IF;

  INSERT INTO public.audit_logs (
    physician_id, actor_id, action, table_name, record_id,
    patient_id, patient_name, old_values, new_values
  ) VALUES (
    v_owner,
    auth.uid(),
    v_action,
    TG_TABLE_NAME,
    NULLIF(v_row->>'id','')::uuid,
    v_patient_id,
    NULLIF(v_row->>'patient_name',''),
    v_old,
    v_new
  );

  RETURN COALESCE(NEW, OLD);
END $$;

REVOKE EXECUTE ON FUNCTION public.audit_phi_change() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Attach to the PHI tables
-- ---------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'patients', 'patient_notes', 'prescriptions', 'lab_results', 'lab_orders',
    'immunizations', 'patient_problems', 'vitals', 'appointments',
    'portal_messages', 'behavioral_screenings', 'sdoh_screenings',
    'patient_documents', 'patient_payments'
  ] LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = t
    ) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS audit_%I_changes ON public.%I', t, t);
      EXECUTE format(
        'CREATE TRIGGER audit_%I_changes AFTER INSERT OR UPDATE OR DELETE ON public.%I
           FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change()', t, t);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 5. Server-side disclosure logging for edge functions
-- ---------------------------------------------------------------------------
-- The AI features transmit chart content to a third-party processor. That is a
-- disclosure, and it is the event a regulator is most likely to ask about, so
-- it gets its own action rather than being folded into 'view'. Callable with
-- the service-role key from an edge function, where there is no auth.uid().

CREATE OR REPLACE FUNCTION public.log_phi_disclosure(
  p_physician_id uuid,
  p_patient_id   uuid,
  p_destination  text,
  p_detail       jsonb DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_owner uuid;
BEGIN
  -- The function is SECURITY DEFINER and granted to `authenticated`, so
  -- p_physician_id must not be trusted from a session caller — otherwise any
  -- signed-in user could inject entries into another physician's stream and
  -- extend their hash chain. A session caller always logs as themselves;
  -- only a service-role caller (no auth.uid(), i.e. an edge function or cron
  -- job) may name the physician on whose behalf it is acting.
  v_owner := COALESCE(auth.uid(), p_physician_id);
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'log_phi_disclosure: no physician to attribute the disclosure to';
  END IF;

  INSERT INTO public.audit_logs (
    physician_id, actor_id, action, table_name, patient_id, new_values
  ) VALUES (
    v_owner,
    auth.uid(),
    'disclose',
    p_destination,
    p_patient_id,
    p_detail
  );
END $$;

REVOKE EXECUTE ON FUNCTION public.log_phi_disclosure(uuid, uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_phi_disclosure(uuid, uuid, text, jsonb) TO authenticated, service_role;
