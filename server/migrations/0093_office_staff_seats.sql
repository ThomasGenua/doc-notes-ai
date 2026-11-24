-- Office staff seats: a clinic's non-clinician staff (front desk, office
-- assistant, manager) run the front desk for the clinicians who allow it.
--
-- Bought by the practice's owner, CAD 49 per staff member per month, as a
-- subscription of its own beside the clinic plan. Who holds a seat is decided
-- in server/src/frontdesk/access.ts: every active member whose role is 'staff',
-- in the order they joined; the first `seats` of them are covered.
--
-- A covered seat reaches what server/src/frontdesk/routes.ts serves and nothing
-- else: the day schedule of each clinician who allows it
-- (practice_front_desk_access), booking and changing their visits, registering
-- patients and editing contact details. Every read and change is recorded in
-- audit_logs against the clinician whose record it is. Notes, transcripts,
-- prescriptions, results, allergies and history are not reachable. This is the
-- one, deliberate exception to solo-clinician tenancy (docs/deployment.md).
--
-- Like practice_subscriptions, both tables are written only by the API server
-- and are not exposed through the data API, so neither is in
-- src/lib/api/database.types.ts.
ALTER TABLE public.gptdoc_plans DROP CONSTRAINT IF EXISTS gptdoc_plans_key_check;
ALTER TABLE public.gptdoc_plans ADD CONSTRAINT gptdoc_plans_key_check
  CHECK (key IN ('free', 'trial', 'pro_monthly', 'pro_yearly', 'clinic_monthly', 'clinic_staff_monthly'));

-- The amount is what the screens show; the Stripe price
-- (STRIPE_CLINIC_STAFF_MONTHLY_PRICE_ID) is what is charged. Keep them the same.
INSERT INTO public.gptdoc_plans
  (key, name, amount_cents, currency, billing_interval, monthly_note_limit, monthly_audio_minutes, features, is_active)
VALUES ('clinic_staff_monthly', 'Office staff', 4900, 'cad', 'month', NULL, NULL,
  '["Front desk for the clinic", "Day schedule, booking and patient registration", "No access to notes or clinical records", "Per staff member, per month"]'::jsonb,
  true)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.practice_staff_subscriptions (
  practice_id uuid PRIMARY KEY REFERENCES public.practices(id) ON DELETE CASCADE,
  plan_key text NOT NULL DEFAULT 'clinic_staff_monthly' REFERENCES public.gptdoc_plans(key),
  seats integer NOT NULL CHECK (seats BETWEEN 1 AND 500),
  purchased_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  -- The practice's Stripe customer, shared with its clinic plan when it has one.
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

ALTER TABLE public.practice_staff_subscriptions ENABLE ROW LEVEL SECURITY;
-- The screens read it through /billing/status, never through the data API.
CREATE POLICY practice_staff_subscription_server_only ON public.practice_staff_subscriptions
  TO authenticated USING (false) WITH CHECK (false);
REVOKE ALL ON public.practice_staff_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.practice_staff_subscriptions TO service_role;

-- A clinician's own decision that the practice's office staff may run their
-- schedule. A row means yes; no row means no. Written by the clinician through
-- PUT /front-desk/clinician, never by an owner or administrator on their behalf:
-- joining a practice does not, by itself, open a clinician's book to anyone.
CREATE TABLE IF NOT EXISTS public.practice_front_desk_access (
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  allowed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (practice_id, physician_id)
);

ALTER TABLE public.practice_front_desk_access ENABLE ROW LEVEL SECURITY;
CREATE POLICY practice_front_desk_access_server_only ON public.practice_front_desk_access
  TO authenticated USING (false) WITH CHECK (false);
REVOKE ALL ON public.practice_front_desk_access FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.practice_front_desk_access TO service_role;

CREATE INDEX IF NOT EXISTS practice_members_active_staff
  ON public.practice_members(practice_id, joined_at, user_id) WHERE is_active AND role = 'staff';
