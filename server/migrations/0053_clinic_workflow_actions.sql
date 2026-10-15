-- These records are available only through the reviewed workflow endpoints.
CREATE TABLE public.referral_exceptions (
  id uuid PRIMARY KEY REFERENCES public.referrals(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK(reason IN ('declined','missing_information','wrong_specialty','patient_unreachable','other')),
  next_action text NOT NULL CHECK(length(next_action) BETWEEN 1 AND 3000),
  due_date date NOT NULL,
  state text NOT NULL CHECK(state IN ('open','resolved','rerouted')),
  replacement_referral_id uuid REFERENCES public.referrals(id),
  version integer NOT NULL CHECK(version>0),
  mutation_id uuid NOT NULL, mutation_hash text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.referral_exception_events (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  referral_id uuid NOT NULL REFERENCES public.referrals(id) ON DELETE CASCADE,
  version integer NOT NULL, snapshot jsonb NOT NULL, request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(referral_id,version)
);
CREATE TABLE public.document_action_reviews (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES public.patient_documents(id) ON DELETE CASCADE,
  source_hash text NOT NULL, actions jsonb NOT NULL,
  state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','applied','dismissed')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  mutation_id uuid NOT NULL, mutation_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX document_action_one_draft ON public.document_action_reviews(physician_id,document_id) WHERE state='draft';
CREATE TABLE public.document_action_receipts (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES public.patient_documents(id) ON DELETE CASCADE,
  review_id uuid NOT NULL REFERENCES public.document_action_reviews(id) ON DELETE CASCADE,
  fingerprint text NOT NULL, kind text NOT NULL CHECK(kind IN ('task','message')),
  task_id uuid REFERENCES public.tasks(id), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(physician_id,document_id,fingerprint)
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['referral_exceptions','referral_exception_events','document_action_reviews','document_action_receipts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY own_workflow ON public.%I TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid())',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
    EXECUTE format('GRANT SELECT,INSERT,DELETE ON public.%I TO authenticated,service_role',t);
    EXECUTE format('CREATE TRIGGER guard_connected_workflow BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_connected_workflow()',t);
  END LOOP;
END $$;
GRANT UPDATE ON public.referral_exceptions,public.document_action_reviews TO authenticated,service_role;

CREATE FUNCTION public.guard_clinic_action_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND (NEW.id<>OLD.id OR NEW.physician_id<>OLD.physician_id OR NEW.patient_id<>OLD.patient_id OR NEW.version<>OLD.version+1) THEN
    RAISE EXCEPTION 'workflow identity and next version required' USING ERRCODE='42501';
  END IF;
  IF TG_TABLE_NAME='referral_exceptions' THEN
    IF NOT EXISTS(SELECT 1 FROM public.referrals r WHERE r.id=NEW.id AND r.patient_id=NEW.patient_id AND r.physician_id=NEW.physician_id) OR
      (NEW.replacement_referral_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.referrals r WHERE r.id=NEW.replacement_referral_id AND r.id<>NEW.id AND r.patient_id=NEW.patient_id AND r.physician_id=NEW.physician_id)) THEN
      RAISE EXCEPTION 'referrals must belong to this chart' USING ERRCODE='42501';
    END IF;
    IF (NEW.state='rerouted') IS DISTINCT FROM (NEW.replacement_referral_id IS NOT NULL) OR (TG_OP='UPDATE' AND OLD.state='rerouted') THEN
      RAISE EXCEPTION 'rerouting is final; follow the replacement referral' USING ERRCODE='42501';
    END IF;
  ELSE
    IF NOT EXISTS(SELECT 1 FROM public.patient_documents d WHERE d.id=NEW.document_id AND d.patient_id=NEW.patient_id AND d.physician_id=NEW.physician_id) OR
      (TG_OP='UPDATE' AND (NEW.document_id<>OLD.document_id OR NEW.source_hash<>OLD.source_hash OR OLD.state<>'draft')) THEN
      RAISE EXCEPTION 'source identity and completed reviews are immutable' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_clinic_action_identity BEFORE INSERT OR UPDATE ON public.referral_exceptions FOR EACH ROW EXECUTE FUNCTION public.guard_clinic_action_identity();
CREATE TRIGGER guard_clinic_action_identity BEFORE INSERT OR UPDATE ON public.document_action_reviews FOR EACH ROW EXECUTE FUNCTION public.guard_clinic_action_identity();
