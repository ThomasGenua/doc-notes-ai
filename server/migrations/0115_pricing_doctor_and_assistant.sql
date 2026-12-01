-- Doctor CAD 79/month, clinic doctor seat CAD 79/month per unit, and annual no
-- longer sold. The admin/assistant seat stays at CAD 49 (clinic_staff_monthly).
--
-- amount_cents is what the screens show; the Stripe price is what is charged.
-- Keep the two equal: the operator creates or matches the Stripe price in the
-- same step as this catalogue change. Deactivating annual does not cancel an
-- existing annual subscription: gptdoc_subscriptions.plan_key still resolves to
-- the retained pro_yearly row, and access-rule.ts keeps it a paid plan.
UPDATE public.gptdoc_plans
   SET amount_cents = 7900, updated_at = now()
 WHERE key = 'pro_monthly' AND amount_cents <> 7900;

UPDATE public.gptdoc_plans
   SET amount_cents = 7900, updated_at = now()
 WHERE key = 'clinic_monthly' AND amount_cents <> 7900;

-- Retained, not deleted: existing annual subscribers still point at this row.
UPDATE public.gptdoc_plans
   SET is_active = false, updated_at = now()
 WHERE key = 'pro_yearly' AND is_active;
