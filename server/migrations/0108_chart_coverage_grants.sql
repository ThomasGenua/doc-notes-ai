-- Timed chart coverage: let a second clinician work one patient's chart for a
-- bounded window without moving ownership of it.
--
-- A row here says: for this practice, this grantee may open this patient's
-- chart from starts_at until ends_at, unless revoked first. It never changes
-- patients.physician_id. The owner keeps full access throughout, and every
-- grantee write still lands on the owner's chart (with the grantee recorded as
-- the actor by public.audit_phi_change()).
--
-- Two deliberate limits:
--
--   * The table is not registered in server/src/authz/policies.ts, so /data
--     answers "No such resource" for it. Grants are managed only through
--     /practice/coverage-grants (server/src/coverage/routes.ts).
--   * A grant is revoked, never extended or re-pointed. The guard trigger
--     below refuses every UPDATE except setting revoked_at once, so a window
--     that has begun cannot be quietly widened.
--
-- Tenancy mode. The application accepts two modes (server/src/config.ts):
-- solo-clinician (default, unchanged) and team-coverage. In solo mode the
-- server refuses to boot when this table holds a row (server/src/index.ts);
-- the table itself is inert either way because no grant can exist.
--
-- No clinical row is rewritten here, and nothing is backfilled.

CREATE TABLE IF NOT EXISTS public.chart_coverage_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  grantee_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  -- CASCADE, not RESTRICT: deleting an account must not fail because it once
  -- granted cover. Removing the grantor removes the cover with them, which is
  -- the safe direction; the account deletion is itself the deliberate purge.
  granted_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('locum', 'covering', 'resident', 'np', 'nurse')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  revoked_at timestamptz,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chart_coverage_grants_window CHECK (ends_at > starts_at),
  -- A window longer than 90 days is a tenancy change, not cover for a shift.
  CONSTRAINT chart_coverage_grants_max_window CHECK (ends_at <= starts_at + interval '90 days'),
  -- An administrator cannot grant cover to themselves; that is self-authorised
  -- access wearing a coverage grant.
  CONSTRAINT chart_coverage_grants_not_self CHECK (grantee_user_id <> granted_by_user_id)
);

COMMENT ON TABLE public.chart_coverage_grants IS
  'Timed permission for one clinician to work one patient chart. Never moves physician_id ownership. Revoked by revoked_at; never extended.';

-- The access check: patient + grantee + end, which is exactly the predicate
-- private.chart_coverage_active() evaluates.
CREATE INDEX IF NOT EXISTS chart_coverage_grants_patient_grantee_end
  ON public.chart_coverage_grants (patient_id, grantee_user_id, ends_at);

-- The owner's grant list, and the grantee's own list.
CREATE INDEX IF NOT EXISTS chart_coverage_grants_practice_patient
  ON public.chart_coverage_grants (practice_id, patient_id);
CREATE INDEX IF NOT EXISTS chart_coverage_grants_grantee_end
  ON public.chart_coverage_grants (grantee_user_id, ends_at);

ALTER TABLE public.chart_coverage_grants ENABLE ROW LEVEL SECURITY;

-- Read: the grantee sees their own cover; the person who granted it sees what
-- they granted; an owner/administrator sees the practice's grants.
DROP POLICY IF EXISTS chart_coverage_grants_read ON public.chart_coverage_grants;
CREATE POLICY chart_coverage_grants_read ON public.chart_coverage_grants
  FOR SELECT TO authenticated
  USING (
    grantee_user_id = auth.uid()
    OR granted_by_user_id = auth.uid()
    -- The clinician whose chart it is can always see who is covering it, even
    -- if they are not the practice's owner/administrator.
    OR EXISTS (SELECT 1 FROM public.patients p
                WHERE p.id = chart_coverage_grants.patient_id
                  AND p.physician_id = auth.uid())
    OR EXISTS (SELECT 1 FROM public.practice_members pm
                WHERE pm.practice_id = chart_coverage_grants.practice_id
                  AND pm.user_id = auth.uid()
                  AND pm.role IN ('owner', 'admin')
                  AND pm.is_active)
  );

-- Write: only an active owner/administrator of the practice, only in their own
-- name, and only for a patient whose owner is an active member of that same
-- practice. The grantee must be an active member too, so a grant to an account
-- that has left the practice cannot be created.
DROP POLICY IF EXISTS chart_coverage_grants_insert ON public.chart_coverage_grants;
CREATE POLICY chart_coverage_grants_insert ON public.chart_coverage_grants
  FOR INSERT TO authenticated
  WITH CHECK (
    granted_by_user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.practice_members pm
                 WHERE pm.practice_id = chart_coverage_grants.practice_id
                   AND pm.user_id = auth.uid()
                   AND pm.role IN ('owner', 'admin')
                   AND pm.is_active)
    AND EXISTS (SELECT 1 FROM public.patients p
                  JOIN public.practice_members owner_pm
                    ON owner_pm.user_id = p.physician_id
                   AND owner_pm.practice_id = chart_coverage_grants.practice_id
                   AND owner_pm.is_active
                 WHERE p.id = chart_coverage_grants.patient_id)
    AND EXISTS (SELECT 1 FROM public.practice_members gm
                 WHERE gm.practice_id = chart_coverage_grants.practice_id
                   AND gm.user_id = chart_coverage_grants.grantee_user_id
                   AND gm.is_active)
  );

-- Update exists only to revoke. The trigger below refuses every other change.
DROP POLICY IF EXISTS chart_coverage_grants_revoke ON public.chart_coverage_grants;
CREATE POLICY chart_coverage_grants_revoke ON public.chart_coverage_grants
  FOR UPDATE TO authenticated
  USING (
    granted_by_user_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.practice_members pm
                WHERE pm.practice_id = chart_coverage_grants.practice_id
                  AND pm.user_id = auth.uid()
                  AND pm.role IN ('owner', 'admin')
                  AND pm.is_active)
  )
  WITH CHECK (
    granted_by_user_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.practice_members pm
                WHERE pm.practice_id = chart_coverage_grants.practice_id
                  AND pm.user_id = auth.uid()
                  AND pm.role IN ('owner', 'admin')
                  AND pm.is_active)
  );

-- No DELETE policy and no DELETE grant: a revoked grant is history. It says
-- who had access to which chart and for how long, which is the record a
-- privacy review asks for.
REVOKE ALL ON public.chart_coverage_grants FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.chart_coverage_grants TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.chart_coverage_grants TO service_role;

-- ---------------------------------------------------------------------------
-- Revoke-only guard
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.chart_coverage_grants_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.practice_id IS DISTINCT FROM OLD.practice_id
     OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
     OR NEW.grantee_user_id IS DISTINCT FROM OLD.grantee_user_id
     OR NEW.granted_by_user_id IS DISTINCT FROM OLD.granted_by_user_id
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'A coverage grant is revoked, never edited. Revoke it and create a new one.';
  END IF;
  IF NEW.revoked_at IS NULL THEN
    RAISE EXCEPTION 'A coverage grant can only be updated to set revoked_at.';
  END IF;
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    RAISE EXCEPTION 'A revoked coverage grant cannot be re-revoked or un-revoked.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.chart_coverage_grants_guard_update() FROM PUBLIC;

DROP TRIGGER IF EXISTS chart_coverage_grants_guard_update ON public.chart_coverage_grants;
CREATE TRIGGER chart_coverage_grants_guard_update
  BEFORE UPDATE ON public.chart_coverage_grants
  FOR EACH ROW EXECUTE FUNCTION private.chart_coverage_grants_guard_update();

-- ---------------------------------------------------------------------------
-- The predicates the chart tables and the application both use
-- ---------------------------------------------------------------------------

/**
 * True when auth.uid() holds an unrevoked grant for this patient that is inside
 * its window. SECURITY DEFINER so the check can be evaluated from a policy on
 * any chart table without depending on that table's own RLS, and so an INSERT
 * policy on this table cannot recurse into itself.
 */
CREATE OR REPLACE FUNCTION private.chart_coverage_active(p_patient_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.chart_coverage_grants g
     WHERE g.patient_id = p_patient_id
       AND g.grantee_user_id = auth.uid()
       AND g.revoked_at IS NULL
       AND g.starts_at <= now()
       AND g.ends_at > now()
  )
$$;
REVOKE ALL ON FUNCTION private.chart_coverage_active(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.chart_coverage_active(uuid) TO authenticated, service_role;

/** The physician who owns a chart. Used to keep grantee writes on that chart. */
CREATE OR REPLACE FUNCTION private.chart_owner(p_patient_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.physician_id FROM public.patients p WHERE p.id = p_patient_id
$$;
REVOKE ALL ON FUNCTION private.chart_owner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.chart_owner(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Chart tables: a grantee reads and writes through the grant
-- ---------------------------------------------------------------------------
--
-- These are permissive policies, OR-ed with the existing physician_id
-- policies. They add access only when a matching grant exists, so a database
-- with none (every solo-clinician deployment) behaves exactly as before.
--
-- The list is derived from the schema rather than written out: every public
-- table that carries both patient_id and physician_id and has RLS enabled.
-- That is the shape of a per-patient clinical row in this schema. A table
-- that does not carry patient_id (note_cosignatures, for one) is reached
-- through its note instead, as it already is.
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT c.table_name
      FROM information_schema.columns c
     WHERE c.table_schema = 'public'
       AND c.column_name = 'patient_id'
       AND EXISTS (
         SELECT 1 FROM information_schema.columns d
          WHERE d.table_schema = 'public'
            AND d.table_name = c.table_name
            AND d.column_name = 'physician_id'
       )
       AND EXISTS (
         SELECT 1 FROM pg_class pc
          WHERE pc.relnamespace = 'public'::regnamespace
            AND pc.relname = c.table_name
            AND pc.relkind = 'r'
            AND pc.relrowsecurity
       )
       -- Evidence tables are not chart content. A coverage grant is about a
       -- patient's clinical record, not about widening who may append to the
       -- audit chain or the break-glass log.
       AND c.table_name NOT IN ('audit_logs', 'audit_log_reviews', 'break_glass_access', 'pilot_metric_events')
     ORDER BY c.table_name
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS chart_coverage_grantee_read ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY chart_coverage_grantee_read ON public.%I FOR SELECT TO authenticated
         USING (private.chart_coverage_active(patient_id))', t);

    EXECUTE format('DROP POLICY IF EXISTS chart_coverage_grantee_insert ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY chart_coverage_grantee_insert ON public.%I FOR INSERT TO authenticated
         WITH CHECK (private.chart_coverage_active(patient_id)
                     AND physician_id = private.chart_owner(patient_id))', t);

    EXECUTE format('DROP POLICY IF EXISTS chart_coverage_grantee_update ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY chart_coverage_grantee_update ON public.%I FOR UPDATE TO authenticated
         USING (private.chart_coverage_active(patient_id))
         WITH CHECK (private.chart_coverage_active(patient_id)
                     AND physician_id = private.chart_owner(patient_id))', t);

    EXECUTE format('DROP POLICY IF EXISTS chart_coverage_grantee_delete ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY chart_coverage_grantee_delete ON public.%I FOR DELETE TO authenticated
         USING (private.chart_coverage_active(patient_id))', t);
  END LOOP;
END;
$$;

-- public.patients is its own subject: the chart id is the row id, not a
-- patient_id column. The owner keeps the existing policy; a grantee may read
-- the row and update it, but may not change who owns it or create a patient.
DROP POLICY IF EXISTS chart_coverage_grantee_read ON public.patients;
CREATE POLICY chart_coverage_grantee_read ON public.patients
  FOR SELECT TO authenticated
  USING (private.chart_coverage_active(id));

DROP POLICY IF EXISTS chart_coverage_grantee_update ON public.patients;
CREATE POLICY chart_coverage_grantee_update ON public.patients
  FOR UPDATE TO authenticated
  USING (private.chart_coverage_active(id))
  WITH CHECK (private.chart_coverage_active(id) AND physician_id = private.chart_owner(id));

-- Note history carries note_id rather than patient_id, so the loop above does
-- not reach it. A covering clinician who may read the note must be able to
-- read its addenda, revisions and co-signatures; without this the chart they
-- are working from is silently missing the corrections and attestations.
-- Read only: adding an addendum or a co-signature remains the author's and the
-- attestor's own act, under the policies already in force.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['note_addenda', 'note_revisions', 'note_cosignatures']
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = t
    ) THEN
      EXECUTE format('DROP POLICY IF EXISTS chart_coverage_grantee_read ON public.%I', t);
      EXECUTE format(
        'CREATE POLICY chart_coverage_grantee_read ON public.%I FOR SELECT TO authenticated
           USING (EXISTS (SELECT 1 FROM public.patient_notes n
                           WHERE n.id = %I.note_id
                             AND private.chart_coverage_active(n.patient_id)))', t, t);
    END IF;
  END LOOP;
END;
$$;
