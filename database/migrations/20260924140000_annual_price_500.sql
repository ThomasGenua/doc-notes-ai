-- GPTDoc V1: yearly total is USD $500 (not $550).
-- Stripe Dashboard must also use a recurring yearly Price at $500; wire its id via STRIPE_PRO_YEARLY_PRICE_ID.

UPDATE public.gptdoc_plans
   SET name = 'Professional',
       amount_cents = 5000,
       currency = 'usd',
       billing_interval = 'month',
       is_active = true,
       updated_at = now()
 WHERE key = 'pro_monthly';

UPDATE public.gptdoc_plans
   SET name = 'Professional',
       amount_cents = 50000,
       currency = 'usd',
       billing_interval = 'year',
       is_active = true,
       updated_at = now()
 WHERE key = 'pro_yearly';

COMMENT ON TABLE public.gptdoc_plans IS
  'Authoritative GPTDoc product catalogue. One Professional plan billed monthly (USD $50) or yearly (USD $500). No free plan or trial is offered.';
