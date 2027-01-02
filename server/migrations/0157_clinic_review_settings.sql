-- An invitation to a clinic does not confer sharing permission. Each consent
-- belongs to one continuous membership. Server-only, no chart data.
CREATE TABLE private.clinic_review_sharing (
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL,
  scope text NOT NULL CHECK (scope IN ('weekly','capacity')),
  shared_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (practice_id, physician_id, scope)
);

-- The sandbox stores only the owner's proposed column aliases and checklist.
-- It cannot store credentials, authorize an endpoint or enable live filing.
CREATE TABLE private.partner_rehearsal (
  practice_id uuid PRIMARY KEY REFERENCES public.practices(id) ON DELETE CASCADE,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  version integer NOT NULL CHECK (version > 0),
  mapping jsonb NOT NULL CHECK (jsonb_typeof(mapping)='object'),
  checklist jsonb NOT NULL CHECK (jsonb_typeof(checklist)='object'),
  checked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON private.clinic_review_sharing, private.partner_rehearsal FROM PUBLIC, anon, authenticated;
