-- The audit hash chain is ordered by something that is not append order.
--
-- Issue #15 reported 4 broken links and hypothesised a concurrency race in
-- audit_phi_change(). The hypothesis is wrong, and the real cause is both
-- simpler and worse: it needs no concurrency at all.
--
-- WHAT THE CHAIN ORDERS BY
--
-- audit_logs is hash-chained per physician. The builder finds the tail with
--
--     ORDER BY created_at DESC, id DESC LIMIT 1
--
-- and every verifier (server/scripts/restore.sh, AuditIntegrityBadge) reads it
-- back with ORDER BY created_at, id. Both therefore depend on (created_at, id)
-- reproducing the order the rows were appended in. It does not.
--
--   * created_at defaults to now(), which in PostgreSQL is TRANSACTION START
--     time. Every audit row written by one transaction carries an identical
--     timestamp, to the microsecond. Two PHI writes in one transaction — insert
--     a patient, then a problem for that patient — always tie.
--   * The tie-break is id, which is gen_random_uuid(). Random. It has no
--     relationship to the order the rows were written in.
--
-- So append order is simply not recoverable from (created_at, id), and the
-- chain has been ordered by a coin flip whenever two rows share a transaction.
--
-- OBSERVED, ON A DEVELOPMENT DATABASE
--
-- 15 broken links across 7 of 36 streams. One stream reads:
--
--   pos id       created_at              action  table_name        prev      self
--   ..
--   3   2d010ad3 14:17:50.195504+00      create  patient_problems  b50f3473  d9379fb1
--   4   3f955c68 14:17:50.195504+00      create  patients          05f5ea9e  b50f3473
--   5   7c923b94 14:17:50.207433+00      disclose ai:transcribe    b50f3473  347541a6
--
-- Identical timestamps on 3 and 4. The true append order was patients →
-- patient_problems (row 3 chains onto row 4's hash), which is also the only
-- order that makes clinical sense. Sorting by id puts them the other way round.
--
-- Row 5 is the part that matters. Its predecessor should be row 3, the actual
-- last row. Its trigger asked for the tail with ORDER BY created_at DESC,
-- id DESC, and among the tied rows that returns the LARGEST uuid — row 4. So
-- row 5 chained onto row 4 as well, and row 4 now has two children.
--
-- That is the real damage. The defect does not merely make the verifier read a
-- correct chain in the wrong order; it makes the BUILDER pick the wrong
-- predecessor, forking the chain and orphaning the row it skipped. 6 of the 7
-- broken streams contain such a fork. Reordering alone cannot repair them:
-- row 5's hash was computed over row 4's hash, and no ordering makes that
-- correct.
--
-- WHY IT MATTERS
--
-- The chain exists so that a deleted or reordered row breaks it rather than
-- disappearing quietly. A chain that breaks on ordinary two-writes-in-one-
-- transaction traffic cannot support that: a tampering attempt and a routine
-- insert look identical, and the honest reading of a broken chain becomes "this
-- happens all the time" — which is how the property dies.
--
-- THE FIX
--
-- Order the chain by a monotonic append counter instead of a timestamp and a
-- random uuid. audit_logs.seq is assigned from a sequence inside the trigger,
-- while the per-physician advisory lock is held, so within a stream the
-- sequence order is exactly the lock acquisition order is exactly the chain
-- order. It is immune to timestamp resolution, to clock adjustment, and to uuid
-- randomness, and it needs no assumption about how many rows a transaction
-- writes.
--
-- The advisory lock already in the trigger is kept. It was always correct — it
-- serialises writers across transactions — it just never addressed this, since
-- the rows that collide here are usually from the same transaction.

-- ---------------------------------------------------------------------------
-- 1. Record the damage before repairing it
-- ---------------------------------------------------------------------------
-- Re-baselining rewrites prev_hash/row_hash, and a chain that has been silently
-- rewritten is worth nothing: an auditor cannot tell repair from tampering.
-- Migration 20260728190000 already re-baselined this table once and left only a
-- comment behind, so the evidence of what was broken then is gone.
--
-- This time the break counts are captured first, per stream, into a table that
-- outlives the migration. Someone asking "was this chain ever rewritten, and
-- what did the rewrite erase" gets an answer with numbers in it.

CREATE TABLE IF NOT EXISTS public.audit_chain_rebaselines (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    migration text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now(),
    reason text NOT NULL,
    rows_rehashed bigint NOT NULL,
    streams_rehashed bigint NOT NULL,
    broken_links_before bigint NOT NULL,
    forked_rows_before bigint NOT NULL,
    -- Per stream, so a physician's own history can be questioned specifically
    -- rather than only in aggregate.
    streams_affected jsonb NOT NULL DEFAULT '[]'::jsonb,
    -- Rows whose append order could not be recovered from the chain and were
    -- ordered by (created_at, id) instead. Named because it is a guess, and a
    -- guess recorded as a guess is different from a guess presented as fact.
    rows_ordered_by_fallback bigint NOT NULL DEFAULT 0
);

COMMENT ON TABLE public.audit_chain_rebaselines IS
  'One row per migration that recomputed audit_logs hashes, with the damage observed beforehand. A rewritten chain is only trustworthy if the rewrite is on the record.';

GRANT SELECT ON public.audit_chain_rebaselines TO authenticated;
GRANT ALL ON public.audit_chain_rebaselines TO service_role;

ALTER TABLE public.audit_chain_rebaselines ENABLE ROW LEVEL SECURITY;

-- Readable by any authenticated user. It names no patient and no physician
-- outside the jsonb summary, and the whole point is that a clinician can check
-- whether their own trail was rewritten without asking the operator who
-- rewrote it.
DROP POLICY IF EXISTS "Authenticated users can read chain rebaselines" ON public.audit_chain_rebaselines;
CREATE POLICY "Authenticated users can read chain rebaselines"
    ON public.audit_chain_rebaselines FOR SELECT TO authenticated USING (true);

-- ---------------------------------------------------------------------------
-- 2. Append order as a first-class column
-- ---------------------------------------------------------------------------

CREATE SEQUENCE IF NOT EXISTS public.audit_logs_seq AS bigint;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS seq bigint;

COMMENT ON COLUMN public.audit_logs.seq IS
  'Append order within the hash chain. Assigned by audit_logs_compute_hash() under the per-physician advisory lock, so sequence order equals chain order. Do not order the chain by created_at: it is transaction start time and ties for every row a transaction writes.';

-- ---------------------------------------------------------------------------
-- 3. Backfill seq, recovering true order from the chain where it survives
-- ---------------------------------------------------------------------------
-- The existing prev_hash links record the order the rows were actually appended
-- in — that is the one thing the old scheme got right, up to the point where it
-- forks. So the backfill walks each stream from its root, following prev_hash,
-- and only falls back to (created_at, id) once the walk reaches a row with zero
-- or several successors. Recovered order is used where it exists; guesswork is
-- confined to the rows that need it and is counted.
--
-- One query per row, which is fine for a table of this size and would not be
-- for a very large one. A deployment with millions of audit rows should expect
-- this migration to take a while; the index below is created to keep the walk
-- from being quadratic.

CREATE INDEX IF NOT EXISTS idx_audit_logs_backfill_walk
  ON public.audit_logs (physician_id, prev_hash);

ALTER TABLE public.audit_logs DISABLE TRIGGER audit_logs_no_update;

DO $$
DECLARE
  phys uuid;
  cur_hash text;
  matches int;
  nxt_id uuid;
  nxt_hash text;
  r record;
  counter bigint := 0;
  fallback bigint := 0;
BEGIN
  FOR phys IN SELECT DISTINCT physician_id FROM public.audit_logs LOOP
    cur_hash := '';

    -- Follow the chain for as long as it is unambiguous.
    LOOP
      SELECT count(*) INTO matches
        FROM public.audit_logs
       WHERE physician_id = phys AND seq IS NULL AND COALESCE(prev_hash, '') = cur_hash;

      -- 0 successors: the end of the stream, or a link the old builder never
      -- wrote. >1: a fork, where two rows claim the same predecessor and the
      -- data does not say which came first. Either way the walk stops here and
      -- the rest is ordered by timestamp.
      EXIT WHEN matches <> 1;

      SELECT id, row_hash INTO nxt_id, nxt_hash
        FROM public.audit_logs
       WHERE physician_id = phys AND seq IS NULL AND COALESCE(prev_hash, '') = cur_hash;

      counter := counter + 1;
      UPDATE public.audit_logs SET seq = counter WHERE id = nxt_id;
      cur_hash := nxt_hash;
    END LOOP;

    -- Whatever the walk could not reach.
    FOR r IN
      SELECT id FROM public.audit_logs
       WHERE physician_id = phys AND seq IS NULL
       ORDER BY created_at, id
    LOOP
      counter := counter + 1;
      fallback := fallback + 1;
      UPDATE public.audit_logs SET seq = counter WHERE id = r.id;
    END LOOP;
  END LOOP;

  -- is_called = false on an empty table so the first real row gets seq 1
  -- rather than 2. Cosmetic, but this is a column people will read forensically
  -- and "why does it start at 2" is a question worth not creating.
  PERFORM setval('public.audit_logs_seq', GREATEST(counter, 1), counter > 0);
  -- Stashed for section 5, which writes the rebaseline record.
  PERFORM set_config('gptdoc.rebaseline_fallback', fallback::text, false);
END $$;

DROP INDEX IF EXISTS public.idx_audit_logs_backfill_walk;

ALTER TABLE public.audit_logs ALTER COLUMN seq SET NOT NULL;
ALTER SEQUENCE public.audit_logs_seq OWNED BY public.audit_logs.seq;

-- Deliberately no column DEFAULT. The trigger assigns seq itself, and a default
-- would be evaluated first and then thrown away, consuming a sequence value per
-- insert and leaving seq reading 126, 128, 130. Gaps do not break verification
-- — it compares neighbours by order, not by arithmetic — but an audit table
-- whose counter visibly skips invites the reading "rows are missing", which is
-- precisely the signal this column exists to make trustworthy.

-- Unique across the whole table rather than per physician: the sequence is
-- global, and a duplicate would mean the trigger was bypassed.
CREATE UNIQUE INDEX IF NOT EXISTS uq_audit_logs_seq ON public.audit_logs (seq);

-- Replaces idx_audit_logs_chain, which indexed the ordering this migration
-- exists to stop using. Left in place would be an index nothing reads.
CREATE INDEX IF NOT EXISTS idx_audit_logs_chain_seq
  ON public.audit_logs (physician_id, seq DESC);
DROP INDEX IF EXISTS public.idx_audit_logs_chain;

-- ---------------------------------------------------------------------------
-- 4. Build the chain by append order
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.audit_logs_compute_hash()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE last_hash text;
BEGIN
  -- Serialize appends within this physician's chain so concurrent writers
  -- cannot both build on the same tail. Released at transaction end, and
  -- re-entrant, so a transaction writing several rows keeps it throughout.
  PERFORM pg_advisory_xact_lock(hashtext('audit_chain:' || NEW.physician_id::text)::bigint);

  -- Taken while the lock is held, which is the whole point: sequence order
  -- within a stream is then exactly the order trigger bodies ran in. Assigned
  -- here rather than by the column default because a default is evaluated
  -- before the lock is acquired, which would put the two orders back out of
  -- step under contention.
  NEW.seq := nextval('public.audit_logs_seq');

  SELECT row_hash INTO last_hash FROM public.audit_logs
   WHERE physician_id = NEW.physician_id AND row_hash IS NOT NULL
   ORDER BY seq DESC LIMIT 1;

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
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------------
-- 5. Re-baseline, and record that it happened
-- ---------------------------------------------------------------------------
-- The digest changed (seq is in it) and 6 streams carry forks that reordering
-- cannot repair, so every hash is recomputed. Row contents are untouched:
-- only prev_hash, row_hash and the new seq change.

DO $$
DECLARE
  r record;
  last_hash text := '';
  cur_phys uuid := NULL;
  new_hash text;
  n_rows bigint := 0;
  n_streams bigint;
  n_broken bigint;
  n_forked bigint;
  streams jsonb;
BEGIN
  -- Measured against the OLD ordering, which is the one that was in force while
  -- the damage accumulated. Reporting it against seq would flatter the result.
  WITH ordered AS (
    SELECT physician_id, prev_hash, row_hash,
           lag(row_hash) OVER (PARTITION BY physician_id ORDER BY created_at, id) AS expected
      FROM public.audit_logs
  ),
  per_stream AS (
    SELECT physician_id,
           count(*) FILTER (WHERE expected IS NOT NULL AND prev_hash IS DISTINCT FROM expected) AS broken_links
      FROM ordered GROUP BY physician_id
  ),
  forks AS (
    SELECT physician_id, count(*) AS forked_rows FROM (
      SELECT physician_id, prev_hash FROM public.audit_logs
       WHERE COALESCE(prev_hash,'') <> ''
       GROUP BY physician_id, prev_hash HAVING count(*) > 1
    ) f GROUP BY physician_id
  )
  SELECT
    COALESCE(sum(p.broken_links), 0),
    COALESCE(sum(f.forked_rows), 0),
    COALESCE(jsonb_agg(jsonb_build_object(
      'physician_id', p.physician_id,
      'broken_links', p.broken_links,
      'forked_rows', COALESCE(f.forked_rows, 0)
    )) FILTER (WHERE p.broken_links > 0 OR f.forked_rows > 0), '[]'::jsonb)
  INTO n_broken, n_forked, streams
  FROM per_stream p LEFT JOIN forks f USING (physician_id);

  FOR r IN SELECT * FROM public.audit_logs ORDER BY physician_id, seq LOOP
    IF cur_phys IS DISTINCT FROM r.physician_id THEN
      cur_phys := r.physician_id;
      last_hash := '';
    END IF;

    new_hash := encode(digest(
      last_hash || r.seq::text || r.id::text || r.physician_id::text ||
      COALESCE(r.actor_id::text,'') || r.action ||
      r.table_name || COALESCE(r.record_id::text,'') ||
      COALESCE(r.patient_id::text,'') || COALESCE(r.old_values::text,'') ||
      COALESCE(r.new_values::text,'') || r.created_at::text, 'sha256'), 'hex');

    UPDATE public.audit_logs SET prev_hash = last_hash, row_hash = new_hash WHERE id = r.id;

    last_hash := new_hash;
    n_rows := n_rows + 1;
  END LOOP;

  SELECT count(DISTINCT physician_id) INTO n_streams FROM public.audit_logs;

  -- Recorded even when nothing was broken. "This chain was rewritten by
  -- migration X and nothing was wrong with it" is a useful thing to be able to
  -- prove, and a table that only gets a row when there is bad news teaches
  -- people to read an empty table as good news.
  INSERT INTO public.audit_chain_rebaselines (
    migration, reason, rows_rehashed, streams_rehashed,
    broken_links_before, forked_rows_before, streams_affected,
    rows_ordered_by_fallback
  ) VALUES (
    '20260812070000_audit-chain-append-order',
    'Chain was ordered by (created_at, id). created_at is transaction start time and ties for every row one transaction writes; id is a random uuid. The tail lookup therefore selected the wrong predecessor among tied rows, forking the chain. Re-baselined onto audit_logs.seq, an append counter assigned under the per-physician advisory lock. See issue #15.',
    n_rows, n_streams, n_broken, n_forked, streams,
    COALESCE(current_setting('gptdoc.rebaseline_fallback', true), '0')::bigint
  );
END $$;

ALTER TABLE public.audit_logs ENABLE TRIGGER audit_logs_no_update;

-- ---------------------------------------------------------------------------
-- 6. One definition of "is this chain intact"
-- ---------------------------------------------------------------------------
-- There were three copies of the verification query — restore.sh, the badge,
-- and the issue — and they could drift apart silently. Worse, all three encoded
-- the ordering this migration is fixing, so fixing it in one place would have
-- left the others reporting breaks on a sound chain.
--
-- SECURITY INVOKER, so RLS decides the scope: a physician verifies their own
-- stream, an operator with service_role verifies everything. That is the same
-- boundary the badge already verified against, now without a second
-- implementation of it.

CREATE OR REPLACE FUNCTION public.verify_audit_chain()
RETURNS TABLE (physician_id uuid, row_count bigint, broken_links bigint, forked_rows bigint)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH ordered AS (
    SELECT a.physician_id, a.prev_hash, a.row_hash,
           lag(a.row_hash) OVER (PARTITION BY a.physician_id ORDER BY a.seq) AS expected
      FROM public.audit_logs a
  ),
  links AS (
    SELECT o.physician_id,
           count(*) AS row_count,
           count(*) FILTER (
             WHERE o.expected IS NOT NULL AND o.prev_hash IS DISTINCT FROM o.expected
           ) AS broken_links
      FROM ordered o GROUP BY o.physician_id
  ),
  forks AS (
    SELECT f.physician_id, count(*) AS forked_rows FROM (
      SELECT a.physician_id, a.prev_hash FROM public.audit_logs a
       WHERE COALESCE(a.prev_hash, '') <> ''
       GROUP BY a.physician_id, a.prev_hash HAVING count(*) > 1
    ) f GROUP BY f.physician_id
  )
  SELECT l.physician_id, l.row_count, l.broken_links, COALESCE(k.forked_rows, 0)
    FROM links l LEFT JOIN forks k ON k.physician_id = l.physician_id
   ORDER BY l.broken_links DESC, l.physician_id;
$$;

COMMENT ON FUNCTION public.verify_audit_chain() IS
  'Per-physician hash chain health. broken_links counts rows whose prev_hash does not match the previous row by append order; forked_rows counts predecessors claimed by more than one row. Both must be zero. Runs as the caller, so RLS decides which streams are visible.';

REVOKE EXECUTE ON FUNCTION public.verify_audit_chain() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verify_audit_chain() TO authenticated, service_role;
