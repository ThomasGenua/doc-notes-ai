-- Practice membership is granted to a person, never imposed on them.
--
-- Any signed-in account can create a practice, and becomes its owner. The
-- membership INSERT policy then let that owner add ANY account to it: an admin
-- branch with no check that the person added ever agreed. Clinician account
-- ids are not secret (the public care directory returns them), so a stranger
-- could make a listed clinician a member of the stranger's practice. Since
-- 0041 that is enough for the stranger to appear in the clinician's handoff
-- colleague list and coverage backup choices, to be handed tasks and away
-- coverage, to read the clinician's published forms and away dates, and,
-- because onboarding and the current-practice choice adopt an existing
-- membership, to have the clinician's practice-scoped work filed under the
-- stranger's practice.
--
-- There is no in-app invitation flow (Practice Management says colleagues are
-- added by an operator), so this closes the API path instead of inventing one:
--
--   * through the API an account can only enrol itself, as owner, in a
--     practice it created, which is what create_practice() and onboarding do;
--   * a membership's account and practice never change after it is written.
--     Otherwise an owner could re-point their own row at someone else and then
--     re-enrol as the practice's creator, which is the same attack in two steps;
--   * operators, with no API actor, still add and remove colleagues directly.
--
-- Deployments that do not enforce RLS rely on the matching rules in
-- server/src/authz/policies.ts and server/src/data/routes.ts.

DROP POLICY IF EXISTS "Admins can manage practice members" ON public.practice_members;
CREATE POLICY "Members enrol themselves only"
  ON public.practice_members FOR INSERT
  WITH CHECK (
    user_id = auth.uid()
    AND role = 'owner'
    AND EXISTS (
      SELECT 1 FROM public.practices pr
       WHERE pr.id = practice_members.practice_id
         AND pr.created_by = auth.uid()
    )
  );

-- The same rule as a trigger, because policies do not bind the admin pool and
-- a WITH CHECK cannot compare a row with its previous version.
CREATE FUNCTION public.guard_practice_membership() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id
    OR NEW.practice_id IS DISTINCT FROM OLD.practice_id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    RAISE EXCEPTION 'a practice membership cannot be moved to another account or practice'
      USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND auth.uid() IS NOT NULL AND NEW.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'colleagues are added by an operator, not through the app'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_practice_membership BEFORE INSERT OR UPDATE ON public.practice_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_practice_membership();
