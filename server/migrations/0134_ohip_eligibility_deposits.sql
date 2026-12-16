-- Each external check applies to the chart identity and service day reviewed.
-- No second copy of the health number, date of birth or partner payload.
CREATE TABLE private.ohip_eligibility (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  note_id uuid NOT NULL REFERENCES public.patient_notes ON DELETE CASCADE,
  identity_hash text NOT NULL,
  service_day date NOT NULL,
  result text NOT NULL CHECK (result IN ('eligible','ineligible','recheck')),
  reference text NOT NULL CHECK (length(reference) BETWEEN 1 AND 64),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ohip_eligibility_lookup ON private.ohip_eligibility
  (physician_id,practice_id,note_id,created_at DESC);

-- Advice reports replace the previous payment for an attempt. A bank entry
-- allocates only the change since the preceding report, including clawbacks.
CREATE TABLE private.ohip_deposits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  reference text NOT NULL CHECK (length(reference) BETWEEN 1 AND 64),
  deposited_on date NOT NULL,
  actual_cents bigint NOT NULL,
  expected_cents bigint NOT NULL,
  variance_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  reversed_at timestamptz,
  reversal_reason text,
  CHECK ((reversed_at IS NULL) = (reversal_reason IS NULL)),
  CHECK ((actual_cents = expected_cents) = (variance_reason IS NULL))
);
CREATE UNIQUE INDEX ohip_deposit_reference ON private.ohip_deposits
  (physician_id,practice_id,lower(reference)) WHERE reversed_at IS NULL;
CREATE INDEX ohip_deposit_history ON private.ohip_deposits (physician_id,practice_id,created_at DESC);

CREATE TABLE private.ohip_allocations (
  deposit_id uuid NOT NULL REFERENCES private.ohip_deposits ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  advice_id bigint NOT NULL REFERENCES private.ohip_advice ON DELETE CASCADE,
  delta_cents bigint NOT NULL CHECK (delta_cents <> 0),
  released boolean NOT NULL DEFAULT false,
  PRIMARY KEY(deposit_id,advice_id)
);
CREATE UNIQUE INDEX ohip_active_allocation ON private.ohip_allocations(advice_id) WHERE NOT released;
ALTER TABLE private.ohip_eligibility ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.ohip_deposits ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.ohip_allocations ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_eligibility ON private.ohip_eligibility TO authenticated USING (physician_id=auth.uid());
CREATE POLICY own_deposits ON private.ohip_deposits TO authenticated USING (physician_id=auth.uid());
CREATE POLICY own_allocations ON private.ohip_allocations TO authenticated USING (physician_id=auth.uid());
GRANT SELECT,INSERT ON private.ohip_eligibility,private.ohip_deposits,private.ohip_allocations TO authenticated;
GRANT UPDATE (reversed_at,reversal_reason) ON private.ohip_deposits TO authenticated;
GRANT UPDATE (released) ON private.ohip_allocations TO authenticated;
