-- Clinical records remain clinician-owned. Only verified account receipts can
-- change the measured amount. Reassignment never resets the original baseline.
CREATE TABLE private.recovery_cases (
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  note_id uuid NOT NULL REFERENCES public.patient_notes ON DELETE CASCADE,
  assignee_id uuid REFERENCES public.users ON DELETE SET NULL,
  baseline integer NOT NULL CHECK (baseline>=0),
  reason text NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  closed_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (physician_id,note_id,practice_id)
);
CREATE INDEX recovery_staff_queue ON private.recovery_cases(practice_id,assignee_id) WHERE closed_at IS NULL;
ALTER TABLE private.recovery_cases ENABLE ROW LEVEL SECURITY;
CREATE POLICY recovery_owner ON private.recovery_cases TO authenticated USING (physician_id=auth.uid()) WITH CHECK (physician_id=auth.uid());
GRANT SELECT, INSERT ON private.recovery_cases TO authenticated;
GRANT UPDATE (assignee_id,acknowledged_at,closed_at,version) ON private.recovery_cases TO authenticated;

-- Protocols are immutable. A manager retires an old protocol before replacing
-- it. Membership, accepted coverage and aggregate sharing are checked by the
-- scoped API in the same transaction as each administrative operation.
CREATE TABLE private.clinic_programs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  approved_by uuid REFERENCES public.users ON DELETE SET NULL,
  settings jsonb NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz
);
CREATE UNIQUE INDEX active_program ON private.clinic_programs(practice_id,lower(settings->>'name')) WHERE retired_at IS NULL;
ALTER TABLE private.clinic_programs ENABLE ROW LEVEL SECURITY;
CREATE POLICY read_clinic_programs ON private.clinic_programs FOR SELECT TO authenticated
  USING (EXISTS (SELECT FROM private.preferred_practice(auth.uid()) p WHERE p.id=practice_id AND p.member_role IN ('owner','admin','provider')));
CREATE POLICY manage_clinic_programs ON private.clinic_programs FOR ALL TO authenticated
  USING (EXISTS (SELECT FROM private.preferred_practice(auth.uid()) p WHERE p.id=practice_id AND p.member_role IN ('owner','admin')))
  WITH CHECK (EXISTS (SELECT FROM private.preferred_practice(auth.uid()) p WHERE p.id=practice_id AND p.member_role IN ('owner','admin')));
GRANT SELECT,INSERT ON private.clinic_programs TO authenticated;
GRANT UPDATE(retired_at) ON private.clinic_programs TO authenticated;

CREATE TABLE private.metric_sharing (
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  joined_at timestamptz NOT NULL,
  PRIMARY KEY (practice_id,physician_id)
);
CREATE TABLE private.safety_acknowledgements (
  owner_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  backup_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  fingerprint text NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id,backup_id,fingerprint)
);
ALTER TABLE private.metric_sharing ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.safety_acknowledgements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.metric_sharing,private.safety_acknowledgements FROM PUBLIC,anon,authenticated;

ALTER TABLE public.physician_documentation_observations DROP CONSTRAINT physician_documentation_observations_rule_id_check;
ALTER TABLE public.physician_documentation_observations ADD CONSTRAINT physician_documentation_observations_rule_id_check
  CHECK (rule_id IN ('bullets','prose','expand-vitals','numbered-plan','concise-vitals-line','uppercase-headings','space-sections'));
ALTER TABLE public.physician_documentation_preferences DROP CONSTRAINT physician_documentation_preferences_rule_id_check;
ALTER TABLE public.physician_documentation_preferences ADD CONSTRAINT physician_documentation_preferences_rule_id_check
  CHECK (rule_id IN ('bullets','prose','expand-vitals','numbered-plan','concise-vitals-line','uppercase-headings','space-sections'));
