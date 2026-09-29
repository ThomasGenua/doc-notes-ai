-- GPTDoc subscriptions are billed in Canadian dollars.
-- Existing Stripe live prices are CAD $50 monthly and CAD $500 yearly.

UPDATE public.gptdoc_plans
   SET name = 'Professional',
       amount_cents = 5000,
       currency = 'cad',
       billing_interval = 'month',
       is_active = true,
       updated_at = now()
 WHERE key = 'pro_monthly';

UPDATE public.gptdoc_plans
   SET name = 'Professional',
       amount_cents = 50000,
       currency = 'cad',
       billing_interval = 'year',
       is_active = true,
       updated_at = now()
 WHERE key = 'pro_yearly';

COMMENT ON TABLE public.gptdoc_plans IS
  'Authoritative GPTDoc product catalogue. One Professional plan billed monthly (CAD $50) or yearly (CAD $500). No free plan or trial is offered.';
