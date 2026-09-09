-- Makes the deny on lab_integration_keys explicit instead of implied.
--
-- 0007 enabled row-level security on the table and wrote no policy, calling it
-- "BYPASSRLS-only, same as refresh_tokens". scripts/check-schema.ts has been
-- failing on main ever since, and it is right to: RLS enabled with no policy
-- is indistinguishable from a table somebody forgot to write policies for, and
-- that exact configuration is what locked the server out of its own session
-- tables once already (see 0004_fix_auth_table_rls.sql).
--
-- The two obvious fixes are both wrong here:
--
--   Disabling RLS trips the other invariant — the table carries physician_id,
--   and a PHI-shaped table without RLS is protected by exactly one layer. The
--   three tables 0004 disabled escape that check only because they key on
--   user_id rather than physician_id.
--
--   The house policy shape, `TO authenticated USING (physician_id =
--   auth.uid())`, cannot work: this table is read by
--   interop/routes.ts through withoutActor(), before any actor exists,
--   because the caller's identity is precisely what it resolves. auth.uid()
--   is NULL there, so an actor-scoped policy denies the only legitimate
--   reader.
--
-- So the rule is written as what it actually is: no end user may read or write
-- this table, ever, by any path. The server reaches it through adminPool,
-- which is the BYPASSRLS role by design — withActor() uses the ordinary
-- non-BYPASSRLS pool, and that split is the whole point of the two pools.
--
-- This is belt and braces rather than the only control. The table is absent
-- from authz/policies.ts's registry, so isTableExposed() 403s it on the
-- generic /data/:table API, and nothing GRANTs it to `authenticated`. What
-- changes here is that the intent is now stated in the schema rather than
-- inferred from the absence of a policy.

DROP POLICY IF EXISTS "Lab integration keys are never readable by end users"
  ON public.lab_integration_keys;

CREATE POLICY "Lab integration keys are never readable by end users"
  ON public.lab_integration_keys
  FOR ALL
  TO authenticated
  USING (false)
  WITH CHECK (false);

COMMENT ON TABLE public.lab_integration_keys IS
  'Hashed lab interface credentials. Read only by the server through withoutActor() on the BYPASSRLS admin pool; the policy denies every authenticated path explicitly.';
