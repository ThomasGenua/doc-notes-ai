-- Create user_roles table for role-based access control
CREATE TABLE public.user_roles (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'physician', 'patient')),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  UNIQUE(user_id, role)
);

-- Enable RLS on user_roles
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

-- Create security definer function to check roles (prevents RLS recursion)
CREATE OR REPLACE FUNCTION public.has_role(check_user_id UUID, check_role TEXT)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.user_roles 
    WHERE user_id = check_user_id AND role = check_role
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- RLS policies for user_roles
CREATE POLICY "Users can view their own roles"
ON public.user_roles FOR SELECT
USING (auth.uid() = user_id);

CREATE POLICY "Physicians can manage patient roles"
ON public.user_roles FOR INSERT
WITH CHECK (
  public.has_role(auth.uid(), 'physician') AND role = 'patient'
);

-- Create patient_portal_accounts table
CREATE TABLE public.patient_portal_accounts (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_login_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable RLS on patient_portal_accounts
ALTER TABLE public.patient_portal_accounts ENABLE ROW LEVEL SECURITY;

-- RLS policies for patient_portal_accounts
CREATE POLICY "Physicians can view portal accounts for their patients"
ON public.patient_portal_accounts FOR SELECT
USING (
  EXISTS (
    SELECT 1 FROM public.patients 
    WHERE patients.id = patient_portal_accounts.patient_id 
    AND patients.physician_id = auth.uid()
  )
);

CREATE POLICY "Physicians can create portal accounts for their patients"
ON public.patient_portal_accounts FOR INSERT
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.patients 
    WHERE patients.id = patient_portal_accounts.patient_id 
    AND patients.physician_id = auth.uid()
  )
);

CREATE POLICY "Physicians can update portal accounts for their patients"
ON public.patient_portal_accounts FOR UPDATE
USING (
  EXISTS (
    SELECT 1 FROM public.patients 
    WHERE patients.id = patient_portal_accounts.patient_id 
    AND patients.physician_id = auth.uid()
  )
);

CREATE POLICY "Patients can view their own portal account"
ON public.patient_portal_accounts FOR SELECT
USING (
  EXISTS (
    SELECT 1 FROM public.patients 
    WHERE patients.id = patient_portal_accounts.patient_id 
    AND patients.email = (SELECT email FROM auth.users WHERE id = auth.uid())
  )
);

-- Create portal_messages table for secure messaging
CREATE TABLE public.portal_messages (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  physician_id UUID NOT NULL,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('physician', 'patient')),
  subject TEXT NOT NULL,
  content TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT false,
  read_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable RLS on portal_messages
ALTER TABLE public.portal_messages ENABLE ROW LEVEL SECURITY;

-- RLS policies for portal_messages
CREATE POLICY "Physicians can view messages for their patients"
ON public.portal_messages FOR SELECT
USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert messages"
ON public.portal_messages FOR INSERT
WITH CHECK (auth.uid() = physician_id AND sender_type = 'physician');

CREATE POLICY "Physicians can update messages (mark read)"
ON public.portal_messages FOR UPDATE
USING (auth.uid() = physician_id);

CREATE POLICY "Patients can view their own messages"
ON public.portal_messages FOR SELECT
USING (
  EXISTS (
    SELECT 1 FROM public.patients 
    WHERE patients.id = portal_messages.patient_id 
    AND patients.email = (SELECT email FROM auth.users WHERE id = auth.uid())
  )
);

CREATE POLICY "Patients can insert messages"
ON public.portal_messages FOR INSERT
WITH CHECK (
  sender_type = 'patient' AND
  EXISTS (
    SELECT 1 FROM public.patients 
    WHERE patients.id = portal_messages.patient_id 
    AND patients.email = (SELECT email FROM auth.users WHERE id = auth.uid())
  )
);

CREATE POLICY "Patients can update their own messages (mark read)"
ON public.portal_messages FOR UPDATE
USING (
  EXISTS (
    SELECT 1 FROM public.patients 
    WHERE patients.id = portal_messages.patient_id 
    AND patients.email = (SELECT email FROM auth.users WHERE id = auth.uid())
  )
);

-- Add trigger for updated_at on new tables
CREATE TRIGGER update_user_roles_updated_at
BEFORE UPDATE ON public.user_roles
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_patient_portal_accounts_updated_at
BEFORE UPDATE ON public.patient_portal_accounts
FOR EACH ROW
EXECUTE FUNCTION public.update_updated_at_column();