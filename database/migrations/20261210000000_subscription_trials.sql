ALTER TABLE public.gptdoc_subscriptions
  ADD COLUMN trial_end timestamptz,
  ADD COLUMN trial_used_at timestamptz;

COMMENT ON COLUMN public.gptdoc_subscriptions.trial_end IS 'Trial end reported by Stripe for the current subscription.';
COMMENT ON COLUMN public.gptdoc_subscriptions.trial_used_at IS 'First known trial or established paid plan on this account, across resubscriptions and customer replacements.';

UPDATE public.gptdoc_subscriptions
   SET trial_used_at = updated_at
 WHERE plan_key <> 'free'
   AND status IN ('active', 'trialing', 'past_due', 'unpaid', 'paused', 'canceled');

-- An older checkout may already have replaced the paid row with an incomplete one.
UPDATE public.gptdoc_subscriptions s
   SET trial_used_at = history.first_paid_use
  FROM (SELECT user_id, min(created_at) AS first_paid_use
          FROM public.gptdoc_usage_events WHERE plan_key <> 'free' GROUP BY user_id) history
 WHERE s.user_id = history.user_id AND s.trial_used_at IS NULL;

-- Keep the history even when an existing row is repurposed for another checkout.
-- An incomplete checkout alone does not consume the offer.
CREATE FUNCTION public.record_subscription_trial_history()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.trial_used_at := COALESCE(OLD.trial_used_at, NEW.trial_used_at);
  END IF;
  IF NEW.plan_key <> 'free' AND (NEW.trial_end IS NOT NULL OR
      NEW.status IN ('active', 'trialing', 'past_due', 'unpaid', 'paused', 'canceled')) THEN
    NEW.trial_used_at := COALESCE(NEW.trial_used_at, now());
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER record_subscription_trial_history
  BEFORE INSERT OR UPDATE ON public.gptdoc_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.record_subscription_trial_history();
