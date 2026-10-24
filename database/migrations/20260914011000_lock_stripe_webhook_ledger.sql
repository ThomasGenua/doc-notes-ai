-- The webhook ledger is internal service state. Keep its denial to ordinary
-- authenticated data requests explicit so schema audits can distinguish this
-- intentional service-only table from an accidentally policy-less table.

DROP POLICY IF EXISTS "authenticated users cannot access Stripe webhook events"
  ON public.stripe_webhook_events;

CREATE POLICY "authenticated users cannot access Stripe webhook events"
  ON public.stripe_webhook_events
  FOR ALL
  TO authenticated
  USING (false)
  WITH CHECK (false);
