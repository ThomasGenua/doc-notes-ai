CREATE INDEX IF NOT EXISTS idx_appointments_scheduled_status
  ON public.appointments (scheduled_at, status);

CREATE INDEX IF NOT EXISTS idx_portal_messages_untriaged
  ON public.portal_messages (created_at ASC)
  WHERE sender_type = 'patient' AND triaged_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_appointments_physician_scheduled
  ON public.appointments (physician_id, scheduled_at DESC);

CREATE INDEX IF NOT EXISTS idx_prescriptions_patient_status
  ON public.prescriptions (patient_id, status);

CREATE INDEX IF NOT EXISTS idx_clinical_alerts_phys_active
  ON public.clinical_alerts (physician_id, is_dismissed, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_tasks_phys_status
  ON public.tasks (physician_id, status, due_date);