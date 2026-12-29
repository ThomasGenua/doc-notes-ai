-- Staff and physician approval records. Keep provider callbacks free of bodies,
-- phone numbers and e-mail addresses.
CREATE TABLE private.postvisit_checks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
 patient_id uuid NOT NULL REFERENCES public.patients ON DELETE CASCADE,
 note_id uuid NOT NULL UNIQUE REFERENCES public.patient_notes ON DELETE CASCADE,
 snapshot text NOT NULL,
 questions text NOT NULL CHECK(length(questions) BETWEEN 10 AND 1800),
 approved_at timestamptz NOT NULL DEFAULT now(),
 scheduled_at timestamptz NOT NULL,
 wait_days int NOT NULL CHECK(wait_days BETWEEN 1 AND 30),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','blocked','sent','cancelled','reviewed')),
 message_id uuid UNIQUE REFERENCES public.portal_messages ON DELETE SET NULL,
 due_at timestamptz,
 reviewed_at timestamptz
);
CREATE INDEX postvisit_due ON private.postvisit_checks(scheduled_at) WHERE state='pending';
ALTER TABLE private.postvisit_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.postvisit_checks FROM PUBLIC,anon,authenticated;
CREATE POLICY clinician_postvisit ON private.postvisit_checks TO authenticated
 USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid() AND current_setting('app.practice_work_write',true)='on'
 AND EXISTS(SELECT FROM public.patient_notes n WHERE n.id=note_id AND n.physician_id=auth.uid() AND n.patient_id=postvisit_checks.patient_id AND n.signed_at IS NOT NULL));
GRANT SELECT,INSERT,UPDATE ON private.postvisit_checks TO authenticated;

CREATE TABLE private.clinic_delivery (
 channel text NOT NULL CHECK(channel IN ('sms','email')),
 provider_id text NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('delivered','failed','bounced','delayed')),
 checked_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(channel,provider_id)
);
ALTER TABLE private.clinic_delivery ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.clinic_delivery FROM PUBLIC,anon,authenticated;
ALTER TABLE private.short_notice_entries ADD COLUMN sms_recipient text;
CREATE TABLE private.opening_runs (
 slot_id uuid PRIMARY KEY REFERENCES public.appointments ON DELETE CASCADE,
 practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
 clinician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
 staff_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
 starts_at timestamptz NOT NULL,
 minutes integer NOT NULL,
 visit_type text NOT NULL,
 approved_at timestamptz NOT NULL DEFAULT now(),
 entries uuid[] NOT NULL,
 offer_id uuid REFERENCES private.short_notice_offers ON DELETE SET NULL,
 state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','paused','ended','interested','callback')),
 checked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.opening_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.opening_runs FROM PUBLIC,anon,authenticated;
