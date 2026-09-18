-- Provider Messages table for inter-provider communication
CREATE TABLE public.provider_messages (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  practice_id UUID REFERENCES public.practices(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL,
  recipient_id UUID NOT NULL,
  patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
  subject TEXT NOT NULL,
  content TEXT NOT NULL,
  priority TEXT DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  is_read BOOLEAN DEFAULT false,
  read_at TIMESTAMP WITH TIME ZONE,
  parent_message_id UUID REFERENCES public.provider_messages(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Patient Feedback table for satisfaction surveys
CREATE TABLE public.patient_feedback (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  practice_id UUID REFERENCES public.practices(id) ON DELETE CASCADE,
  patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
  overall_rating INTEGER CHECK (overall_rating BETWEEN 1 AND 5),
  nps_score INTEGER CHECK (nps_score BETWEEN 0 AND 10),
  wait_time_rating INTEGER CHECK (wait_time_rating BETWEEN 1 AND 5),
  provider_rating INTEGER CHECK (provider_rating BETWEEN 1 AND 5),
  staff_rating INTEGER CHECK (staff_rating BETWEEN 1 AND 5),
  facility_rating INTEGER CHECK (facility_rating BETWEEN 1 AND 5),
  comments TEXT,
  would_recommend BOOLEAN,
  response_text TEXT,
  responded_by UUID,
  responded_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Task Templates table for reusable task definitions
CREATE TABLE public.task_templates (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  practice_id UUID REFERENCES public.practices(id) ON DELETE CASCADE,
  created_by UUID NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  default_priority TEXT DEFAULT 'medium' CHECK (default_priority IN ('low', 'medium', 'high', 'urgent')),
  default_due_days INTEGER DEFAULT 1,
  category TEXT,
  is_recurring BOOLEAN DEFAULT false,
  recurrence_pattern TEXT CHECK (recurrence_pattern IN ('daily', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly')),
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Consent Forms table for digital signatures
CREATE TABLE public.consent_forms (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  practice_id UUID REFERENCES public.practices(id) ON DELETE CASCADE,
  patient_id UUID REFERENCES public.patients(id) ON DELETE CASCADE NOT NULL,
  form_type TEXT NOT NULL,
  form_version TEXT DEFAULT '1.0',
  form_content TEXT NOT NULL,
  signature_data TEXT,
  signed_at TIMESTAMP WITH TIME ZONE,
  signed_by_name TEXT,
  witness_name TEXT,
  ip_address TEXT,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'signed', 'declined', 'expired')),
  expires_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

-- Enable RLS on all new tables
ALTER TABLE public.provider_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consent_forms ENABLE ROW LEVEL SECURITY;

-- RLS Policies for provider_messages
CREATE POLICY "Users can view messages in their practice" ON public.provider_messages
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.practice_members 
      WHERE practice_members.practice_id = provider_messages.practice_id 
      AND practice_members.user_id = auth.uid() 
      AND practice_members.is_active = true
    )
  );

CREATE POLICY "Users can send messages in their practice" ON public.provider_messages
  FOR INSERT WITH CHECK (
    sender_id = auth.uid() AND
    EXISTS (
      SELECT 1 FROM public.practice_members 
      WHERE practice_members.practice_id = provider_messages.practice_id 
      AND practice_members.user_id = auth.uid() 
      AND practice_members.is_active = true
    )
  );

CREATE POLICY "Users can update their own messages" ON public.provider_messages
  FOR UPDATE USING (
    recipient_id = auth.uid() OR sender_id = auth.uid()
  );

-- RLS Policies for patient_feedback
CREATE POLICY "Practice members can view feedback" ON public.patient_feedback
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.practice_members 
      WHERE practice_members.practice_id = patient_feedback.practice_id 
      AND practice_members.user_id = auth.uid() 
      AND practice_members.is_active = true
    )
  );

CREATE POLICY "Practice members can manage feedback" ON public.patient_feedback
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.practice_members 
      WHERE practice_members.practice_id = patient_feedback.practice_id 
      AND practice_members.user_id = auth.uid() 
      AND practice_members.is_active = true
    )
  );

-- RLS Policies for task_templates
CREATE POLICY "Practice members can view task templates" ON public.task_templates
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.practice_members 
      WHERE practice_members.practice_id = task_templates.practice_id 
      AND practice_members.user_id = auth.uid() 
      AND practice_members.is_active = true
    )
  );

CREATE POLICY "Practice members can manage task templates" ON public.task_templates
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.practice_members 
      WHERE practice_members.practice_id = task_templates.practice_id 
      AND practice_members.user_id = auth.uid() 
      AND practice_members.is_active = true
    )
  );

-- RLS Policies for consent_forms
CREATE POLICY "Practice members can view consent forms" ON public.consent_forms
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.practice_members 
      WHERE practice_members.practice_id = consent_forms.practice_id 
      AND practice_members.user_id = auth.uid() 
      AND practice_members.is_active = true
    )
  );

CREATE POLICY "Practice members can manage consent forms" ON public.consent_forms
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.practice_members 
      WHERE practice_members.practice_id = consent_forms.practice_id 
      AND practice_members.user_id = auth.uid() 
      AND practice_members.is_active = true
    )
  );

-- Add indexes for performance
CREATE INDEX idx_provider_messages_recipient ON public.provider_messages(recipient_id);
CREATE INDEX idx_provider_messages_sender ON public.provider_messages(sender_id);
CREATE INDEX idx_provider_messages_practice ON public.provider_messages(practice_id);
CREATE INDEX idx_patient_feedback_practice ON public.patient_feedback(practice_id);
CREATE INDEX idx_patient_feedback_patient ON public.patient_feedback(patient_id);
CREATE INDEX idx_task_templates_practice ON public.task_templates(practice_id);
CREATE INDEX idx_consent_forms_patient ON public.consent_forms(patient_id);

-- Add trigger for task_templates updated_at
CREATE TRIGGER update_task_templates_updated_at
  BEFORE UPDATE ON public.task_templates
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();