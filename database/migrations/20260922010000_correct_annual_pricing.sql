-- Ensure the launch catalogue annual price is USD $550.
-- Existing historical migrations remain immutable; this migration corrects databases that already applied them.

UPDATE public.gptdoc_plans
   SET name = 'Professional Monthly',
       amount_cents = 5000,
       currency = 'usd',
       billing_interval = 'month',
       is_active = true,
       updated_at = now()
 WHERE key = 'pro_monthly';

UPDATE public.gptdoc_plans
   SET name = 'Professional Annual',
       amount_cents = 55000,
       currency = 'usd',
       billing_interval = 'year',
       is_active = true,
       updated_at = now()
 WHERE key = 'pro_yearly';

COMMENT ON TABLE public.gptdoc_plans IS
  'Authoritative GPTDoc product catalogue. Professional Monthly is USD $50 and Professional Annual is USD $550. No free plan or trial is offered.';
