-- Lets a clinician see their own practice membership row.
--
-- The second half of the same defect as 20260814093000. `practice_members`
-- RLS is:
--
--   INSERT  WITH CHECK (is_practice_admin(...) OR (user_id = auth.uid() AND role = 'owner'))
--   SELECT  USING (private.is_practice_member(auth.uid(), practice_id))
--
-- The INSERT check is fine: creating your own 'owner' row is explicitly
-- allowed, and that is exactly what happens when someone creates a practice.
-- The SELECT policy is the problem. It answers "are you a member of this
-- practice" by querying `practice_members` — so for the row being inserted, it
-- asks whether the row exists before the insert is visible to that subquery,
-- and the answer is no.
--
-- The API writes every row as `INSERT ... RETURNING`, because the client calls
-- `.insert(...).select()`. PostgreSQL applies SELECT policies to rows produced
-- by RETURNING, so the insert fails with
--
--   new row violates row-level security policy for table "practice_members"
--
-- Verified the same way as the practices case: the identical INSERT without
-- RETURNING succeeds, with RETURNING it does not.
--
-- The consequence was an orphaned practice. Creating one inserted the practice
-- and then failed to insert the owner membership — and the UI only logged that
-- second failure to the console, so it reported success and left a practice
-- nobody was a member of. Nobody could administer it, and (before the
-- created_by branch added in the previous migration) nobody could even see it.
--
-- Seeing your own membership row needs no lookup: `user_id = auth.uid()` is
-- decidable from the row itself, which is what breaks the self-reference. It
-- is also plainly correct on its own terms — a clinician being able to see
-- which practices they belong to is not a widening anyone would argue against.
--
-- The general shape is worth stating, because it will recur: a SELECT policy
-- that answers a question by querying its own table makes that table
-- un-insertable through this API. Any such policy needs a branch that can be
-- decided from the candidate row alone.

DROP POLICY IF EXISTS "Members can view practice members" ON public.practice_members;
CREATE POLICY "Members can view practice members"
ON public.practice_members FOR SELECT
USING (
  user_id = auth.uid()
  OR private.is_practice_member(auth.uid(), practice_id)
);
