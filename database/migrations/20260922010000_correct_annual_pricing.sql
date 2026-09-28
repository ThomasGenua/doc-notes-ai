-- Correct the launch catalogue after the annual price was previously entered
-- as $550. Existing historical migrations remain immutable; this migration is
-- the authoritative correction for databases that already applied them.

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
       amount_cents = 45000,
       currency = 'usd',
       billing_interval = 'year',
       is_active = true,
       updated_at = now()
 WHERE key = 'pro_yearly';

COMMENT ON TABLE public.gptdoc_plans IS
  'Authoritative GPTDoc product catalogue. Professional Monthly is USD $50 and Professional Annual is USD $450. No free plan or trial is offered.';
