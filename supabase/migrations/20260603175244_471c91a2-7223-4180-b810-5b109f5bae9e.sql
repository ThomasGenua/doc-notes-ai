
-- Restrict intake responses to authenticated users
DROP POLICY IF EXISTS "Anyone can create responses" ON public.intake_responses;
CREATE POLICY "Authenticated users can create responses"
  ON public.intake_responses FOR INSERT TO authenticated
  WITH CHECK (auth.uid() IS NOT NULL);

-- Move SECURITY DEFINER helpers out of the exposed API schema
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO postgres, service_role;

ALTER FUNCTION public.has_role(uuid, text) SET SCHEMA private;
ALTER FUNCTION public.is_practice_admin(uuid, uuid) SET SCHEMA private;
ALTER FUNCTION public.is_practice_member(uuid, uuid) SET SCHEMA private;

-- Grant execute so RLS (which evaluates as the invoking role) can still call them
GRANT EXECUTE ON FUNCTION private.has_role(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_practice_admin(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_practice_member(uuid, uuid) TO authenticated, service_role;

-- Recreate policies that referenced the public-schema functions to use private schema
-- practice_locations
DROP POLICY IF EXISTS "Practice members can view locations" ON public.practice_locations;
CREATE POLICY "Practice members can view locations"
  ON public.practice_locations FOR SELECT TO authenticated
  USING (private.is_practice_member(auth.uid(), practice_id));

DROP POLICY IF EXISTS "Practice admins can manage locations" ON public.practice_locations;
CREATE POLICY "Practice admins can manage locations"
  ON public.practice_locations FOR ALL TO authenticated
  USING (private.is_practice_admin(auth.uid(), practice_id))
  WITH CHECK (private.is_practice_admin(auth.uid(), practice_id));

-- user_roles
DROP POLICY IF EXISTS "Physicians can assign patient role to non-staff" ON public.user_roles;
CREATE POLICY "Physicians can assign patient role to non-staff"
  ON public.user_roles FOR INSERT TO authenticated
  WITH CHECK (
    private.has_role(auth.uid(), 'physician')
    AND role = 'patient'
    AND user_id <> auth.uid()
    AND NOT EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = user_roles.user_id
        AND ur.role IN ('physician','admin','nurse','medical_assistant','front_desk','billing')
    )
  );

DROP POLICY IF EXISTS "Admins can insert any role" ON public.user_roles;
CREATE POLICY "Admins can insert any role"
  ON public.user_roles FOR INSERT TO authenticated
  WITH CHECK (private.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admins can update roles" ON public.user_roles;
CREATE POLICY "Admins can update roles"
  ON public.user_roles FOR UPDATE TO authenticated
  USING (private.has_role(auth.uid(), 'admin'))
  WITH CHECK (private.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS "Admins can delete roles" ON public.user_roles;
CREATE POLICY "Admins can delete roles"
  ON public.user_roles FOR DELETE TO authenticated
  USING (private.has_role(auth.uid(), 'admin'));
