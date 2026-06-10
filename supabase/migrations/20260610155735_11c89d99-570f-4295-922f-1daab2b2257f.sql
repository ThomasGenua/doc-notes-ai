
CREATE TABLE public.fhir_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  resource_type text NOT NULL,
  criteria text,
  endpoint_url text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  secret_token text,
  last_fired_at timestamptz,
  fire_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fhir_subscriptions TO authenticated;
GRANT ALL ON public.fhir_subscriptions TO service_role;
ALTER TABLE public.fhir_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "owners manage fhir subscriptions" ON public.fhir_subscriptions
  FOR ALL USING (auth.uid() = physician_id) WITH CHECK (auth.uid() = physician_id);
CREATE TRIGGER fhir_subs_updated BEFORE UPDATE ON public.fhir_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.fhir_subscription_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES public.fhir_subscriptions(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  resource_type text NOT NULL,
  resource_id text,
  status text NOT NULL,
  http_status integer,
  error_message text,
  payload_summary text,
  delivered_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fhir_subscription_deliveries TO authenticated;
GRANT ALL ON public.fhir_subscription_deliveries TO service_role;
ALTER TABLE public.fhir_subscription_deliveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY "owners view deliveries" ON public.fhir_subscription_deliveries
  FOR SELECT USING (auth.uid() = physician_id);
CREATE POLICY "owners insert deliveries" ON public.fhir_subscription_deliveries
  FOR INSERT WITH CHECK (auth.uid() = physician_id);
CREATE INDEX idx_fhir_deliveries_sub ON public.fhir_subscription_deliveries(subscription_id, delivered_at DESC);

CREATE TABLE public.hl7_message_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  message_id text,
  message_type text,
  sending_facility text,
  ack_code text NOT NULL,
  ack_message text,
  raw_excerpt text,
  received_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.hl7_message_log TO authenticated;
GRANT ALL ON public.hl7_message_log TO service_role;
ALTER TABLE public.hl7_message_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "owners hl7 log" ON public.hl7_message_log
  FOR ALL USING (auth.uid() = physician_id) WITH CHECK (auth.uid() = physician_id);
CREATE INDEX idx_hl7_log_recv ON public.hl7_message_log(physician_id, received_at DESC);
