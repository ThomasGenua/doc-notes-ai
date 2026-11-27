-- The audit chain still forks, and the fork needs no concurrency bug.
--
-- 20260812070000_audit-chain-append-order.sql fixed the *ordering* of the chain
-- by replacing (created_at, id) with an append counter, seq, assigned in the
-- trigger under a per-physician advisory lock. That fix is sound for the traffic
-- it was measured on, and it is not enough. Four streams on this database are
-- still forked, and one of them forked nine hours after that migration was
-- applied. All four forks have the same signature:
--
--   seq 2973  action=update  created_at 19:31:07.514  prev=9a11f443
--   seq 2975  action=export  created_at 19:31:07.498  prev=9a11f443   <- same
--
-- Two rows chained onto one predecessor, and the one with the EARLIER
-- created_at carries the LATER seq. created_at is transaction start time, so
-- the export transaction opened first and assigned its seq second: it spent time
-- waiting for the lock that the update transaction held.
--
-- WHAT ACTUALLY HAPPENS
--
-- The trigger reads the tail with a plain SELECT. That read sees whatever the
-- calling transaction's snapshot sees, which is not the same thing as what was
-- committed when the lock was acquired:
--
--   * READ COMMITTED (the default) takes a fresh snapshot per statement, so
--     after the advisory lock is granted the tail read sees the other writer's
--     committed row. Correct.
--   * REPEATABLE READ freezes the snapshot at the transaction's first query.
--     The patient-export path uses it deliberately (patient-export.ts,
--     coverage-paperwork.ts) so a multi-page bundle is internally consistent.
--     Such a transaction can block on the advisory lock, be granted it AFTER
--     the other writer committed, and still read a tail that predates that
--     commit. It then chains onto a predecessor that already has a child.
--
-- Reproduction, on this database, no concurrency in the trigger needed:
--   A: BEGIN ISOLATION LEVEL REPEATABLE READ; SELECT ... audit_logs (snapshot)
--   B: INSERT audit_logs ... ; COMMIT
--   A: INSERT audit_logs ... ; COMMIT
-- A's row is chained onto the tail A could see, not the tail that exists. This
-- is the {update, export} pair above, exactly: the export is the repeatable-read
-- side.
--
-- WHY A LOCK CANNOT FIX IT
--
-- Serialising the writers is not sufficient, because the problem is the age of
-- the snapshot, not the order of the appends. Under REPEATABLE READ there is no
-- way to ask plpgsql for a fresh read: every statement in the transaction uses
-- the same snapshot. So the append must either read a tail it can trust, or
-- refuse and let the caller retry. Silently forking is the one option that must
-- not exist.
--
-- THE FIX
--
-- Keep the append counter and the advisory lock. Add a chain tip per stream,
-- audit_chain_tips, updated by the trigger in the same transaction as the row:
--
--   * The tip is read with SELECT ... FOR UPDATE. Under READ COMMITTED that
--     re-reads the newest committed version, so the tail is correct. Under
--     REPEATABLE READ, if another transaction committed an append after our
--     snapshot, PostgreSQL raises 40001 serialization_failure rather than
--     handing back the stale row -- which is precisely the case we must not
--     chain through.
--   * The caller retries (see withActor), taking a fresh snapshot, and the
--     retried append chains onto the true tail.
--
-- The tip is a second record of the chain's last hash. That is deliberate: the
-- audit_logs row it describes is append-only and cannot be locked against a
-- concurrent append, so there is nothing on audit_logs itself for the lock to
-- conflict with. The tip row is the thing that changes on every append, so it is
-- the thing that can report "someone else appended after you started".

-- ---------------------------------------------------------------------------
-- 1. The tip table
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.audit_chain_tips (
    physician_id uuid PRIMARY KEY,
    seq          bigint NOT NULL,
    row_hash     text NOT NULL,
    updated_at   timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.audit_chain_tips IS
  'Last appended row of each physician''s audit hash chain: the tail the next append must chain onto. Written only by audit_logs_compute_hash(); read under FOR UPDATE so a stale snapshot fails instead of forking the chain.';

-- Seed every stream that already has hashed rows, so the first append after
-- this migration chains onto the real tail rather than onto nothing. Streams
-- with no hashed rows get their tip from their first append.
INSERT INTO public.audit_chain_tips (physician_id, seq, row_hash)
SELECT DISTINCT ON (a.physician_id) a.physician_id, a.seq, a.row_hash
  FROM public.audit_logs a
 WHERE a.row_hash IS NOT NULL
 ORDER BY a.physician_id, a.seq DESC
ON CONFLICT (physician_id) DO UPDATE
  SET seq = EXCLUDED.seq, row_hash = EXCLUDED.row_hash, updated_at = now();

-- A uuid naming a physician is what check:schema reads as per-custodian data,
-- so RLS is on. It carries no PHI -- a hash and a counter -- and no request path
-- reads it: the trigger is SECURITY DEFINER and runs as the table owner, which
-- is why it is not in the authorization registry either. The policy exists so
-- that this table is not a deny-all table with RLS on, and so that a physician
-- may read their own tip if a future integrity screen wants it.
ALTER TABLE public.audit_chain_tips ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Physicians can view their own chain tip" ON public.audit_chain_tips;
CREATE POLICY "Physicians can view their own chain tip"
  ON public.audit_chain_tips FOR SELECT TO authenticated
  USING (auth.uid() = physician_id);

REVOKE ALL ON public.audit_chain_tips FROM PUBLIC;
REVOKE ALL ON public.audit_chain_tips FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.audit_chain_tips FROM authenticated;
GRANT SELECT ON public.audit_chain_tips TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. The trigger, reading a tail it can trust
-- ---------------------------------------------------------------------------
-- The digest composition is byte-for-byte what 20260812070000 installed. It is
-- not changed here: verify_audit_chain() checks prev_hash links but does not
-- recompute row_hash, so a changed digest would look like a sound chain while
-- every historical hash became unverifiable.

CREATE OR REPLACE FUNCTION public.audit_logs_compute_hash()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  last_hash   text;
  last_seq    bigint;
  tip_created int;
  iso         text;
BEGIN
  -- Serialize appends within this physician's chain so concurrent writers
  -- cannot both build on the same tail. Released at transaction end, and
  -- re-entrant, so a transaction writing several rows keeps it throughout.
  PERFORM pg_advisory_xact_lock(hashtext('audit_chain:' || NEW.physician_id::text)::bigint);

  -- Assigned here rather than by the column default because a default is
  -- evaluated before the lock is acquired, which would put the two orders back
  -- out of step under contention.
  NEW.seq := nextval('public.audit_logs_seq');

  -- The tip is the thing a concurrent append updates, so it is the thing that
  -- can tell us whether our snapshot is older than the chain. FOR UPDATE is
  -- load-bearing: in REPEATABLE READ it raises 40001 when the row was changed by
  -- a transaction that committed after our snapshot began, instead of returning
  -- the stale version.
  INSERT INTO public.audit_chain_tips (physician_id, seq, row_hash)
  VALUES (NEW.physician_id, 0, '')
  ON CONFLICT (physician_id) DO NOTHING;
  GET DIAGNOSTICS tip_created = ROW_COUNT;

  SELECT t.row_hash, t.seq INTO last_hash, last_seq
    FROM public.audit_chain_tips t
   WHERE t.physician_id = NEW.physician_id
     FOR UPDATE;

  IF NOT FOUND THEN
    -- A tip exists -- the INSERT above did not create one -- but it is not
    -- visible to this snapshot. Another writer appended after this transaction
    -- started; chaining onto the tail we can see would fork the chain.
    RAISE EXCEPTION 'audit chain append: the chain tip is newer than this transaction''s snapshot'
      USING ERRCODE = '40001',
            HINT = 'Retry the transaction; the append will chain onto the newer tail.';
  END IF;

  IF tip_created = 1 THEN
    -- First append recorded for this stream. Normally that means the stream is
    -- empty and '' is the correct predecessor. Verify that rather than assume
    -- it, because a stream whose rows predate the backfill above would
    -- otherwise start a fresh chain beside its existing one.
    SELECT a.row_hash, a.seq INTO last_hash, last_seq
      FROM public.audit_logs a
     WHERE a.physician_id = NEW.physician_id AND a.row_hash IS NOT NULL
     ORDER BY a.seq DESC LIMIT 1;

    IF FOUND THEN
      -- Rows exist that the backfill did not seed. Only a read-committed
      -- snapshot can be trusted to say that this is the whole tail.
      iso := current_setting('transaction_isolation');
      IF iso <> 'read committed' THEN
        RAISE EXCEPTION 'audit chain append: cannot establish the chain tail from a % snapshot', iso
          USING ERRCODE = '40001',
                HINT = 'Retry the transaction; the append will chain onto the newer tail.';
      END IF;
      UPDATE public.audit_chain_tips
         SET seq = last_seq, row_hash = last_hash, updated_at = now()
       WHERE physician_id = NEW.physician_id;
    ELSE
      last_hash := NULL;
    END IF;
  END IF;

  NEW.prev_hash := COALESCE(last_hash, '');
  -- seq is inside the digest so a row's position is covered by its own hash.
  -- Renumbering rows to reorder a stream now changes every hash from that point
  -- on, rather than quietly succeeding.
  NEW.row_hash := encode(digest(
    NEW.prev_hash || NEW.seq::text || NEW.id::text || NEW.physician_id::text ||
    COALESCE(NEW.actor_id::text,'') || NEW.action ||
    NEW.table_name || COALESCE(NEW.record_id::text,'') ||
    COALESCE(NEW.patient_id::text,'') || COALESCE(NEW.old_values::text,'') ||
    COALESCE(NEW.new_values::text,'') || NEW.created_at::text, 'sha256'), 'hex');

  UPDATE public.audit_chain_tips
     SET seq = NEW.seq, row_hash = NEW.row_hash, updated_at = now()
   WHERE physician_id = NEW.physician_id;

  RETURN NEW;
END $function$;

REVOKE EXECUTE ON FUNCTION public.audit_logs_compute_hash() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Note what this does NOT do
-- ---------------------------------------------------------------------------
-- No existing chain is re-baselined here. The four forked streams on this
-- database keep their rows and their evidence; rewriting them would be the
-- second silent chain rewrite in this table's history, and deciding to do that
-- is an operator's call, recorded in audit_chain_rebaselines with a reason. What
-- changes is that no new fork can be created, and a writer that would have
-- created one now gets 40001 and retries.
