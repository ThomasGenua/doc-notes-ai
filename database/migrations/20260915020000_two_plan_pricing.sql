-- GPTDoc V1 has exactly two active product tiers: Free and Professional at
-- CAD $12/month. Keep the historical yearly row for subscription FK safety,
-- but do not expose or sell it to new customers.

UPDATE public.gptdoc_plans
   SET name = 'Professional',
       amount_cents = 1200,
       currency = 'cad',
       billing_interval = 'month',
       monthly_note_limit = 500,
       monthly_audio_minutes = 3000,
       features = '["Everything in Free", "500 AI-generated notes per month", "3,000 transcription minutes per month", "Priority support"]'::jsonb,
       is_active = true,
       updated_at = now()
 WHERE key = 'pro_monthly';

UPDATE public.gptdoc_plans
   SET is_active = false,
       updated_at = now()
 WHERE key = 'pro_yearly';

COMMENT ON TABLE public.gptdoc_plans IS
  'Authoritative GPTDoc product catalogue. V1 exposes Free and CAD $12/month Professional; inactive rows are retained for historical subscription references.';
