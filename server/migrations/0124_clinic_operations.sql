-- Clinical workflows are available through scoped service actions only.
CREATE TABLE private.visit_accounts (
  id uuid PRIMARY KEY,
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients ON DELETE CASCADE,
  note_id uuid REFERENCES public.patient_notes ON DELETE CASCADE,
  appointment_id uuid REFERENCES public.appointments ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('eligibility','claim','invoice','excluded')),
  source_hash text NOT NULL,
  record_hash text NOT NULL,
  support_hashes text[] NOT NULL DEFAULT '{}',
  request_hash text NOT NULL,
  packet jsonb NOT NULL,
  stage text NOT NULL CHECK(stage IN ('prepared','received','submitted','rejected','paid','adjusted','eligible','ineligible','invoiced','excluded')),
  paid_cents integer NOT NULL DEFAULT 0 CHECK(paid_cents>=0),
  revision integer NOT NULL DEFAULT 0,
  reference text,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind='eligibility' AND note_id IS NULL AND appointment_id IS NOT NULL)
    OR (kind<>'eligibility' AND note_id IS NOT NULL))
);
CREATE UNIQUE INDEX visit_account_current ON private.visit_accounts(physician_id,note_id)
  WHERE stage<>'rejected';
CREATE UNIQUE INDEX eligibility_subject ON private.visit_accounts(physician_id,appointment_id,source_hash)
  WHERE kind='eligibility';
CREATE INDEX visit_account_activity ON private.visit_accounts(physician_id,updated_at);
CREATE TABLE private.visit_account_events (
  account_id uuid NOT NULL REFERENCES private.visit_accounts ON DELETE CASCADE,
  revision integer NOT NULL, event_hash text NOT NULL, stage text NOT NULL,
  reference text NOT NULL, paid_cents integer NOT NULL, reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id,revision)
);
CREATE TABLE private.patient_watches (
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients ON DELETE CASCADE,
  generation uuid NOT NULL REFERENCES private.research_watches(generation) ON DELETE CASCADE,
  since timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (patient_id,generation)
);
CREATE TABLE private.clinical_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients ON DELETE CASCADE,
  kind text NOT NULL, source_id text NOT NULL, source_hash text NOT NULL,
  task_id uuid REFERENCES public.tasks ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(physician_id,patient_id,kind,source_id,source_hash)
);

ALTER TABLE private.visit_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.visit_account_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.patient_watches ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.clinical_actions ENABLE ROW LEVEL SECURITY;
CREATE POLICY visit_ownership ON private.visit_accounts TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid());
CREATE POLICY visit_events ON private.visit_account_events TO authenticated USING(EXISTS(SELECT 1 FROM private.visit_accounts a WHERE a.id=account_id));
CREATE POLICY watch_links ON private.patient_watches TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid());
CREATE POLICY clinical_ownership ON private.clinical_actions TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid());
GRANT SELECT,INSERT ON private.visit_accounts,private.visit_account_events,private.clinical_actions,private.patient_watches TO authenticated;
GRANT DELETE ON private.patient_watches TO authenticated;
GRANT UPDATE(task_id) ON private.clinical_actions TO authenticated;
GRANT UPDATE(stage,paid_cents,revision,reference,reason,updated_at) ON private.visit_accounts TO authenticated;

-- Public registration, verified software payments and signed telephone callbacks
-- go through the privileged service, with no direct client grants.
CREATE TABLE private.channel_referrals (
  user_id uuid PRIMARY KEY REFERENCES public.users ON DELETE CASCADE,
  partner text NOT NULL, basis_points integer NOT NULL CHECK(basis_points BETWEEN 0 AND 10000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX channel_enrolments ON private.channel_referrals(partner,created_at);
CREATE TABLE private.channel_earnings (
  invoice_id text PRIMARY KEY, partner text NOT NULL, subscription_id text NOT NULL,
  paid_on date NOT NULL, currency text NOT NULL,
  gross_cents bigint NOT NULL CHECK(gross_cents>0), commission_cents bigint NOT NULL CHECK(commission_cents>=0),
  basis_points integer NOT NULL CHECK(basis_points BETWEEN 0 AND 10000)
);
CREATE INDEX channel_period ON private.channel_earnings(partner, paid_on);
CREATE TABLE private.desk_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  call_id text NOT NULL UNIQUE, phone text NOT NULL, reason text NOT NULL CHECK(reason IN ('book','cancel','change','callback')),
  created_at timestamptz NOT NULL DEFAULT now(), handled_at timestamptz, handled_by uuid REFERENCES public.users ON DELETE SET NULL
);
CREATE INDEX desk_pending ON private.desk_requests(practice_id,created_at) WHERE handled_at IS NULL;
ALTER TABLE private.channel_referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.channel_earnings ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.desk_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.channel_referrals, private.channel_earnings, private.desk_requests FROM PUBLIC, anon, authenticated;

-- Serialize competing local and partner decisions on the same signed visit.
CREATE FUNCTION private.guard_parallel_claim() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.note_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('account:' || NEW.note_id::text));
  IF EXISTS(SELECT 1 FROM private.visit_accounts a WHERE a.physician_id=NEW.physician_id
      AND a.note_id=NEW.note_id AND a.stage<>'rejected') THEN
    RAISE EXCEPTION 'Existing visit billing decision' USING ERRCODE='23505';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_parallel_claim BEFORE INSERT OR UPDATE OF note_id ON public.ohip_claims
 FOR EACH ROW EXECUTE FUNCTION private.guard_parallel_claim();
