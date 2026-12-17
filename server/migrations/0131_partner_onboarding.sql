-- Commissionable software invoices only. Historical billing reasons are unknown.
ALTER TABLE private.channel_earnings ADD COLUMN renewal boolean;
CREATE TABLE private.channel_onboarding (
  partner text NOT NULL,
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  stage text NOT NULL CHECK(stage IN ('registered','training','pilot','launched','paused')),
  changed_by uuid REFERENCES public.users ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL CHECK(version>0),
  PRIMARY KEY(partner,practice_id)
);
ALTER TABLE private.channel_onboarding ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.channel_onboarding FROM PUBLIC,anon,authenticated;
