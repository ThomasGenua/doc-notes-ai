
-- 1. Appointment Reminders table
CREATE TABLE public.appointment_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE CASCADE,
  physician_id UUID NOT NULL,
  patient_id UUID,
  patient_name TEXT NOT NULL,
  patient_email TEXT,
  patient_phone TEXT,
  channel TEXT NOT NULL DEFAULT 'email',
  status TEXT NOT NULL DEFAULT 'pending',
  scheduled_for TIMESTAMPTZ NOT NULL,
  sent_at TIMESTAMPTZ,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.appointment_reminders ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their own reminders"
  ON public.appointment_reminders FOR SELECT
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their own reminders"
  ON public.appointment_reminders FOR INSERT
  WITH CHECK (auth.uid() = physician_id);

CREATE POLICY "Physicians can update their own reminders"
  ON public.appointment_reminders FOR UPDATE
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can delete their own reminders"
  ON public.appointment_reminders FOR DELETE
  USING (auth.uid() = physician_id);

-- 2. Role Permissions table
CREATE TABLE public.role_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role TEXT NOT NULL,
  permission TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(role, permission)
);

ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can view role permissions"
  ON public.role_permissions FOR SELECT
  TO authenticated
  USING (true);

CREATE POLICY "Admins can manage role permissions"
  ON public.role_permissions FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- 3. Patient Payments table
CREATE TABLE public.patient_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID NOT NULL REFERENCES public.patients(id),
  claim_id UUID REFERENCES public.claims(id),
  amount NUMERIC NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'card',
  card_last_four TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  reference_number TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.patient_payments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view payments for their patients"
  ON public.patient_payments FOR SELECT
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.patients
    WHERE patients.id = patient_payments.patient_id
    AND patients.physician_id = auth.uid()
  ));

CREATE POLICY "Physicians can insert payments for their patients"
  ON public.patient_payments FOR INSERT
  TO authenticated
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.patients
    WHERE patients.id = patient_payments.patient_id
    AND patients.physician_id = auth.uid()
  ));

CREATE POLICY "Physicians can update payments for their patients"
  ON public.patient_payments FOR UPDATE
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.patients
    WHERE patients.id = patient_payments.patient_id
    AND patients.physician_id = auth.uid()
  ));

-- Allow patient portal users to view their own payments
CREATE POLICY "Patients can view their own payments"
  ON public.patient_payments FOR SELECT
  TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.patients
    WHERE patients.id = patient_payments.patient_id
    AND patients.email = (SELECT email FROM auth.users WHERE id = auth.uid())
  ));

-- Allow patient portal users to insert payments
CREATE POLICY "Patients can make payments"
  ON public.patient_payments FOR INSERT
  TO authenticated
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.patients
    WHERE patients.id = patient_payments.patient_id
    AND patients.email = (SELECT email FROM auth.users WHERE id = auth.uid())
  ));

-- Seed default role permissions
INSERT INTO public.role_permissions (role, permission) VALUES
  ('admin', 'view_patients'), ('admin', 'edit_patients'), ('admin', 'delete_patients'),
  ('admin', 'view_notes'), ('admin', 'edit_notes'), ('admin', 'delete_notes'),
  ('admin', 'manage_billing'), ('admin', 'admin_settings'), ('admin', 'manage_roles'),
  ('admin', 'view_audit_log'), ('admin', 'manage_staff'),
  ('physician', 'view_patients'), ('physician', 'edit_patients'),
  ('physician', 'view_notes'), ('physician', 'edit_notes'), ('physician', 'delete_notes'),
  ('physician', 'manage_billing'), ('physician', 'view_audit_log'),
  ('nurse', 'view_patients'), ('nurse', 'edit_patients'),
  ('nurse', 'view_notes'), ('nurse', 'edit_notes'),
  ('billing', 'view_patients'), ('billing', 'manage_billing'),
  ('front_desk', 'view_patients'), ('front_desk', 'edit_patients');
