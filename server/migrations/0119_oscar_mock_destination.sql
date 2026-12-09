-- Independent destination for the test adapter. Only identifiers and the signed
-- content fingerprint are retained. A historical sync acknowledgement is not a receipt.
CREATE TABLE private.oscar_mock_chart_receipts (
  integration_id uuid NOT NULL REFERENCES public.oscar_integrations(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL,
  patient_reference_hash text NOT NULL,
  content_hash text NOT NULL,
  receipt_reference text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(integration_id,idempotency_key)
);
REVOKE ALL ON private.oscar_mock_chart_receipts FROM PUBLIC, anon, authenticated;
COMMENT ON COLUMN public.oscar_note_syncs.reconciled_at IS
  'When the clinician recorded an independent chart check for a sent or uncertain write. This never changes delivery status.';
