-- GPTDoc SaaS plans and Stripe subscription state.
-- This is deliberately separate from claims, invoices and all other medical
-- billing tables. Stripe is the source of truth for payment state; this table
-- is the local entitlement projection used by the application.

CREATE TABLE IF NOT EXISTS public.gptdoc_plans (
  key text PRIMARY KEY CHECK (key IN ('free', 'pro_monthly', 'pro_yearly')),
  name text NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents >= 0),
  currency text NOT NULL DEFAULT 'cad' CHECK (char_length(currency) = 3),
  billing_interval text CHECK (billing_interval IN ('month', 'year')),
  monthly_note_limit integer CHECK (monthly_note_limit IS NULL OR monthly_note_limit > 0),
  monthly_audio_minutes integer CHECK (monthly_audio_minutes IS NULL OR monthly_audio_minutes > 0),
  features jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(features) = 'array'),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.gptdoc_plans
  (key, name, amount_cents, currency, billing_interval, monthly_note_limit, monthly_audio_minutes, features)
VALUES
  ('free', 'Free', 0, 'cad', NULL, 10, 60,
   '["Core consultation workflow", "10 AI-generated notes per month", "60 transcription minutes per month"]'::jsonb),
  ('pro_monthly', 'Professional', 4000, 'cad', 'month', 500, 3000,
   '["Everything in Free", "500 AI-generated notes per month", "3,000 transcription minutes per month", "Priority support"]'::jsonb),
  ('pro_yearly', 'Professional', 44000, 'cad', 'year', 500, 3000,
   '["Everything in Free", "500 AI-generated notes per month", "3,000 transcription minutes per month", "Priority support", "Save $40 compared with monthly billing"]'::jsonb)
ON CONFLICT (key) DO UPDATE SET
  name = EXCLUDED.name,
  amount_cents = EXCLUDED.amount_cents,
  currency = EXCLUDED.currency,
  billing_interval = EXCLUDED.billing_interval,
  monthly_note_limit = EXCLUDED.monthly_note_limit,
  monthly_audio_minutes = EXCLUDED.monthly_audio_minutes,
  features = EXCLUDED.features,
  is_active = true,
  updated_at = now();

CREATE TABLE IF NOT EXISTS public.gptdoc_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  plan_key text NOT NULL DEFAULT 'free' REFERENCES public.gptdoc_plans(key),
  stripe_customer_id text UNIQUE,
  stripe_subscription_id text UNIQUE,
  stripe_price_id text,
  status text NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'trialing', 'past_due', 'unpaid', 'incomplete',
               'incomplete_expired', 'paused', 'canceled')
  ),
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  canceled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gptdoc_subscriptions_customer
  ON public.gptdoc_subscriptions(stripe_customer_id)
  WHERE stripe_customer_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.stripe_webhook_events (
  event_id text PRIMARY KEY,
  event_type text NOT NULL,
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'processed', 'failed')),
  last_error text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

-- Phase 2 stores only non-secret connection preparation. OAuth credentials,
-- tokens and API synchronization intentionally belong to Phase 3 and must
-- remain server-side when implemented.
CREATE TABLE IF NOT EXISTS public.oscar_integration_settings (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  base_url text NOT NULL CHECK (base_url ~ '^https://'),
  status text NOT NULL DEFAULT 'ready_for_authorization'
    CHECK (status IN ('ready_for_authorization', 'connected', 'error', 'disconnected')),
  oscar_provider_reference text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.gptdoc_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gptdoc_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oscar_integration_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "authenticated users read active GPTDoc plans" ON public.gptdoc_plans;
CREATE POLICY "authenticated users read active GPTDoc plans"
  ON public.gptdoc_plans FOR SELECT TO authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS "users read their GPTDoc subscription" ON public.gptdoc_subscriptions;
CREATE POLICY "users read their GPTDoc subscription"
  ON public.gptdoc_subscriptions FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "users manage their OSCAR preparation" ON public.oscar_integration_settings;
CREATE POLICY "users manage their OSCAR preparation"
  ON public.oscar_integration_settings FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

GRANT SELECT ON public.gptdoc_plans TO authenticated;
GRANT SELECT ON public.gptdoc_subscriptions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.oscar_integration_settings TO authenticated;
GRANT ALL ON public.gptdoc_plans, public.gptdoc_subscriptions, public.stripe_webhook_events TO service_role;

COMMENT ON TABLE public.gptdoc_subscriptions IS
  'Local entitlement projection for GPTDoc SaaS billing. Not medical billing.';
COMMENT ON TABLE public.stripe_webhook_events IS
  'Stripe event idempotency ledger. Payloads are intentionally not stored.';
