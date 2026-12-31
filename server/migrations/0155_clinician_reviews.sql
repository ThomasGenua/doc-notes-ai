-- Append-only records of local reviews. Neither table changes a referral or
-- claim, nor stores a chart quotation, specialist address or health number.
CREATE TABLE private.referral_checks (
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients ON DELETE CASCADE,
  referral_id uuid NOT NULL REFERENCES public.referrals ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision>0),
  source_at timestamptz NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('no_answer','waiting','information_requested','escalated')),
  next_on date NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (physician_id, referral_id, revision)
);

CREATE TABLE private.ohip_service_decisions (
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  note_id uuid NOT NULL REFERENCES public.patient_notes ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Z][0-9]{3}[A-Z]$'),
  revision integer NOT NULL CHECK (revision>0),
  evidence_hash text NOT NULL CHECK (evidence_hash ~ '^[0-9a-f]{64}$'),
  decision text NOT NULL CHECK (decision IN ('included','unsupported','inapplicable','restore')),
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (physician_id,practice_id,note_id,code,revision)
);

ALTER TABLE private.referral_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.ohip_service_decisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.referral_checks,private.ohip_service_decisions FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON private.referral_checks,private.ohip_service_decisions TO authenticated;

CREATE POLICY current_referral_owner ON private.referral_checks FOR ALL TO authenticated
  USING (physician_id=auth.uid() AND EXISTS (
    SELECT FROM public.referrals r JOIN public.patients p ON p.id=r.patient_id AND p.physician_id=r.physician_id
    WHERE r.id=referral_checks.referral_id AND r.physician_id=auth.uid() AND p.id=referral_checks.patient_id
      AND p.archived_at IS NULL AND NOT EXISTS (
        SELECT FROM public.consent_directives c WHERE c.patient_id=p.id AND c.physician_id=p.physician_id
          AND c.effective_on<=public.clinic_today() AND (c.withdrawn_on IS NULL OR c.withdrawn_on>public.clinic_today())
      )
  ));

CREATE POLICY current_service_owner ON private.ohip_service_decisions FOR ALL TO authenticated
  USING (physician_id=auth.uid() AND EXISTS (
    SELECT FROM public.patient_notes n JOIN public.patients p ON p.id=n.patient_id AND p.physician_id=n.physician_id
    JOIN public.practice_members m ON m.user_id=n.physician_id AND m.is_active AND m.role IN ('owner','admin','provider')
    WHERE n.id=ohip_service_decisions.note_id AND n.physician_id=auth.uid() AND p.id=ohip_service_decisions.patient_id
      AND m.practice_id=ohip_service_decisions.practice_id AND n.signed_at IS NOT NULL
      AND p.archived_at IS NULL AND NOT EXISTS (
        SELECT FROM public.consent_directives c WHERE c.patient_id=p.id AND c.physician_id=p.physician_id
          AND c.effective_on<=public.clinic_today() AND (c.withdrawn_on IS NULL OR c.withdrawn_on>public.clinic_today())
      )
  ));
