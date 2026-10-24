-- GPTDoc V1 launch: $50/month and $550/year, no free plan for sale,
-- expand verification statuses, and clarify the five-day SLA.

UPDATE public.gptdoc_plans
   SET name = 'Professional Monthly',
       amount_cents = 5000,
       currency = 'usd',
       billing_interval = 'month',
       monthly_note_limit = NULL,
       monthly_audio_minutes = NULL,
       features = '["Unlimited AI clinical notes", "Unlimited consultation transcription", "Consultation history", "Doctor review and finalization", "Priority support"]'::jsonb,
       is_active = true,
       updated_at = now()
 WHERE key = 'pro_monthly';

UPDATE public.gptdoc_plans
   SET name = 'Professional Annual',
       amount_cents = 55000,
       currency = 'usd',
       billing_interval = 'year',
       monthly_note_limit = NULL,
       monthly_audio_minutes = NULL,
       features = '["Everything in monthly", "Two months free vs monthly billing", "Unlimited AI clinical notes", "Unlimited consultation transcription", "Priority support"]'::jsonb,
       is_active = true,
       updated_at = now()
 WHERE key = 'pro_yearly';

UPDATE public.gptdoc_plans
   SET is_active = false,
       name = 'Free (retired)',
       updated_at = now()
 WHERE key = 'free';

COMMENT ON TABLE public.gptdoc_plans IS
  'Authoritative GPTDoc product catalogue. V1 sells Professional Monthly ($50) and Professional Annual ($550) only. No free plan or trial.';

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_professional_verification_status_check;
ALTER TABLE public.users
  ADD CONSTRAINT users_professional_verification_status_check
  CHECK (professional_verification_status IN (
    'pending', 'verified', 'rejected', 'needs_more_information', 'suspended'
  ));

COMMENT ON COLUMN public.users.professional_verification_deadline IS
  'Administrative review SLA target only. Does not revoke paid access when elapsed while status remains pending.';

CREATE TABLE IF NOT EXISTS public.gptdoc_admin_notification_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key text NOT NULL UNIQUE,
  event_type text NOT NULL,
  target_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.gptdoc_admin_notification_ledger IS
  'Idempotency ledger for admin notification emails (verification submissions, etc.).';
