-- A clinic plan: one subscription, bought by a practice's owner, that covers a
-- number of the practice's clinicians (seats).
--
-- The practice and its members already exist (practices, practice_members),
-- and colleagues join through practice_invitations. This adds what the clinic
-- pays for. The rule that turns a seat into access is in
-- server/src/billing/access-rule.ts; who holds a seat is decided in SQL in
-- server/src/billing/access.ts (CLINIC_SEAT_JOIN):
--
--   * every active member who is not 'staff' takes a seat, the owner first and
--     then in the order they joined;
--   * the first `seats` of them are covered, the rest keep their own plan or
--     trial until the owner adds seats.
--
-- Like gptdoc_subscriptions, this table is only ever written by the API server
-- from a subscription fetched from Stripe, never from the browser. For the
-- same reason it is not in src/lib/api/database.types.ts: that file is
-- generated from the tables the data API exposes (npm run check:types), and
-- this one, like gptdoc_subscriptions, is not one of them.
ALTER TABLE public.gptdoc_plans DROP CONSTRAINT IF EXISTS gptdoc_plans_key_check;
ALTER TABLE public.gptdoc_plans ADD CONSTRAINT gptdoc_plans_key_check
  CHECK (key IN ('free', 'trial', 'pro_monthly', 'pro_yearly', 'clinic_monthly'));

-- The amount is what the screens show; the Stripe price
-- (STRIPE_CLINIC_MONTHLY_PRICE_ID) is what is charged. Keep them the same.
INSERT INTO public.gptdoc_plans
  (key, name, amount_cents, currency, billing_interval, monthly_note_limit, monthly_audio_minutes, features, is_active)
VALUES ('clinic_monthly', 'Clinic', 4500, 'cad', 'month', NULL, NULL,
  '["Unlimited AI clinical notes", "Unlimited consultation transcription", "One bill for the clinic", "Per clinician, per month"]'::jsonb,
  true)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.practice_subscriptions (
  practice_id uuid PRIMARY KEY REFERENCES public.practices(id) ON DELETE CASCADE,
  plan_key text NOT NULL DEFAULT 'clinic_monthly' REFERENCES public.gptdoc_plans(key),
  seats integer NOT NULL CHECK (seats BETWEEN 1 AND 500),
  purchased_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  stripe_customer_id text UNIQUE,
  stripe_subscription_id text UNIQUE,
  stripe_price_id text,
  status text NOT NULL CHECK (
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

CREATE INDEX IF NOT EXISTS practice_members_active_user
  ON public.practice_members(user_id) WHERE is_active;

ALTER TABLE public.practice_subscriptions ENABLE ROW LEVEL SECURITY;
-- The screens read it through /billing/status, never through the data API.
CREATE POLICY practice_subscription_server_only ON public.practice_subscriptions
  TO authenticated USING (false) WITH CHECK (false);
REVOKE ALL ON public.practice_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.practice_subscriptions TO service_role;
