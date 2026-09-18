-- Makes it possible to create a practice at all.
--
-- `practices` RLS is:
--
--   INSERT  WITH CHECK (auth.uid() IS NOT NULL)          -- anyone signed in
--   SELECT  USING (EXISTS (... practice_members ...))    -- members only
--
-- and the API inserts every row as
--
--   WITH inserted AS (INSERT ... RETURNING *) SELECT ... FROM inserted
--
-- because the client calls `.insert(...).select().single()`. PostgreSQL applies
-- the SELECT policy to rows produced by RETURNING, so the freshly inserted
-- practice is checked against "is the caller a member of it" — and membership
-- is written in the *next* statement, because `practice_members.practice_id`
-- references a practice that has to exist first.
--
-- The insert therefore fails, every time, with
--
--   new row violates row-level security policy for table "practices"
--
-- Verified directly: the same INSERT without RETURNING succeeds; with RETURNING
-- it does not. So on any deployment running ENFORCE_DATABASE_RLS=true — the
-- documented production setup, and the only one where RLS is a real control —
-- no practice has ever been creatable through the application. That is also
-- why nothing could ever set a billing jurisdiction: the row that holds it
-- could not be written.
--
-- `created_by` breaks the cycle by giving the SELECT policy something true at
-- the moment of insert. It is worth having on its own terms — the delete policy
-- already reaches into practice_members to find an owner, and "who made this"
-- is a fact worth recording — but the reason it exists is the above.
--
-- The INSERT policy tightens rather than loosens: previously any authenticated
-- user could insert a practice row with any contents; now the row must name the
-- caller as its creator, which is checked by the database rather than trusted
-- from the client.

ALTER TABLE public.practices
  ADD COLUMN IF NOT EXISTS created_by uuid;

-- Existing rows: attribute to the owner membership where there is one. Any
-- practice with no owner row stays NULL, which is honest — nobody knows who
-- made it — and those rows remain visible through the membership branch.
UPDATE public.practices p
   SET created_by = pm.user_id
  FROM public.practice_members pm
 WHERE pm.practice_id = p.id
   AND pm.role = 'owner'
   AND p.created_by IS NULL;

COMMENT ON COLUMN public.practices.created_by IS
  'Who created the practice. Load-bearing: the SELECT policy uses it so that INSERT ... RETURNING can see the row before the owner practice_members row exists.';

DROP POLICY IF EXISTS "Members can view their practices" ON public.practices;
CREATE POLICY "Members can view their practices"
ON public.practices FOR SELECT
USING (
  created_by = auth.uid()
  OR EXISTS (
    SELECT 1 FROM public.practice_members
     WHERE practice_members.practice_id = practices.id
       AND practice_members.user_id = auth.uid()
       AND practice_members.is_active = true
  )
);

DROP POLICY IF EXISTS "Users can create practices" ON public.practices;
CREATE POLICY "Users can create practices"
ON public.practices FOR INSERT
TO authenticated
WITH CHECK (created_by = auth.uid());
