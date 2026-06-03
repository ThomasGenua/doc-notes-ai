
-- 1) practice_locations: remove public SELECT, scope to practice members
DROP POLICY IF EXISTS "Users can view practice locations" ON public.practice_locations;
CREATE POLICY "Practice members can view locations"
  ON public.practice_locations FOR SELECT TO authenticated
  USING (public.is_practice_member(auth.uid(), practice_id));

-- 2) consent_forms fallback for owning physician
CREATE POLICY "Owning physician can manage consent forms"
  ON public.consent_forms FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.patients p WHERE p.id = consent_forms.patient_id AND p.physician_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.patients p WHERE p.id = consent_forms.patient_id AND p.physician_id = auth.uid()));

-- 3) patient_feedback fallback for owning physician
CREATE POLICY "Owning physician can manage patient feedback"
  ON public.patient_feedback FOR ALL TO authenticated
  USING (
    (patient_feedback.patient_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.patients p WHERE p.id = patient_feedback.patient_id AND p.physician_id = auth.uid()))
    OR (patient_feedback.appointment_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.appointments a WHERE a.id = patient_feedback.appointment_id AND a.physician_id = auth.uid()))
  )
  WITH CHECK (
    (patient_feedback.patient_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.patients p WHERE p.id = patient_feedback.patient_id AND p.physician_id = auth.uid()))
    OR (patient_feedback.appointment_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.appointments a WHERE a.id = patient_feedback.appointment_id AND a.physician_id = auth.uid()))
  );

-- 4) task_templates fallback for creator
CREATE POLICY "Creators can manage their task templates"
  ON public.task_templates FOR ALL TO authenticated
  USING (created_by = auth.uid())
  WITH CHECK (created_by = auth.uid());

-- 5) user_roles privilege escalation hardening
DROP POLICY IF EXISTS "Physicians can manage patient roles" ON public.user_roles;

CREATE POLICY "Physicians can assign patient role to non-staff"
  ON public.user_roles FOR INSERT TO authenticated
  WITH CHECK (
    public.has_role(auth.uid(), 'physician')
    AND role = 'patient'
    AND user_id <> auth.uid()
    AND NOT EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = user_roles.user_id
        AND ur.role IN ('physician','admin','nurse','medical_assistant','front_desk','billing')
    )
  );

CREATE POLICY "Admins can insert any role"
  ON public.user_roles FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can update roles"
  ON public.user_roles FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can delete roles"
  ON public.user_roles FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- 6) Hide 2FA secrets from PostgREST SELECT (service role still has access)
REVOKE SELECT (two_factor_secret, backup_codes) ON public.profiles FROM anon, authenticated;

-- 7) Restrict SECURITY DEFINER helper execution
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_practice_admin(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_practice_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_practice_admin(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_practice_member(uuid, uuid) TO authenticated, service_role;
