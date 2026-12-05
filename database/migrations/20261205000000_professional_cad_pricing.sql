-- SubscriptionView reads this catalogue. Stripe Checkout uses configured Price IDs.
UPDATE public.gptdoc_plans
   SET amount_cents = CASE key WHEN 'pro_monthly' THEN 7900 ELSE 79000 END,
       currency = 'cad',
       updated_at = now()
 WHERE key IN ('pro_monthly', 'pro_yearly');

COMMENT ON TABLE public.gptdoc_plans IS
  'Professional subscriptions are billed in CAD, monthly or annually. No free plan or trial is offered.';
