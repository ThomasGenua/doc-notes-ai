
-- 1. Tighten practices INSERT policy
DROP POLICY IF EXISTS "Users can create practices" ON public.practices;
CREATE POLICY "Users can create practices"
ON public.practices
FOR INSERT
TO authenticated
WITH CHECK (auth.uid() IS NOT NULL);

-- 2. Lock down SECURITY DEFINER functions
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_practice_admin(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_practice_member(uuid, uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.has_role(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_practice_admin(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_practice_member(uuid, uuid) TO authenticated;
