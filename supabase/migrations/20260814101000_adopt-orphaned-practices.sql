-- Repairs practices left with no members.
--
-- A practice with no `practice_members` row is unusable in a specific way: it
-- cannot be administered (every update and delete policy requires an admin or
-- owner membership), no jurisdiction can be read from it, and it is invisible
-- to everyone except whoever created it. It is not corrupt data — it is a
-- practice that exists and that nobody can reach.
--
-- Two ways they were produced, both now fixed:
--
--   * The owner membership insert was refused by RLS (20260814094000), and the
--     UI only wrote that failure to the console, so it reported success.
--   * The practice and the membership were two separate HTTP requests, so any
--     failure between them committed the first without the second
--     (20260814100000 makes them one transaction).
--
-- Adoption, not deletion. A practice may already carry locations, consent
-- forms and patient feedback by foreign key, and deleting rows to tidy up a
-- consistency problem on a system that holds health records is the wrong
-- instinct — the fix is to make the row reachable again, by the person the
-- database already records as having created it.
--
-- Practices with neither members nor a `created_by` cannot be attributed to
-- anyone. This migration deliberately leaves them alone rather than guessing:
-- there is no signal that would distinguish the right owner from an arbitrary
-- one, and silently handing a practice to the wrong clinician is worse than
-- leaving an unreachable row in place. check-schema reports them instead, so
-- they are visible rather than merely tolerated.

INSERT INTO public.practice_members (practice_id, user_id, role, is_active)
SELECT p.id, p.created_by, 'owner', true
  FROM public.practices p
 WHERE p.created_by IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.practice_members pm WHERE pm.practice_id = p.id
   )
ON CONFLICT (practice_id, user_id) DO NOTHING;
