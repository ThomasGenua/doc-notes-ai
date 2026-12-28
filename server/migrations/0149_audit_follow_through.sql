-- Persist only explicitly selected coded lines. Never link external references to charts.
CREATE TABLE private.audit_recovery (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
 physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
 assignee_id uuid REFERENCES public.users ON DELETE SET NULL,
 visit text NOT NULL CHECK (visit ~ '^V-[A-F0-9]{4,16}$' AND visit !~ '[0-9]{10}'),
 member text NOT NULL CHECK (member ~ '^M-[A-F0-9]{4,16}$' AND member !~ '[0-9]{10}'),
 line integer NOT NULL CHECK (line BETWEEN 1 AND 99999),
 service_day date NOT NULL,
 model text NOT NULL CHECK (model IN ('FFS','FHO','FHN')),
 code text NOT NULL CHECK (code ~ '^[A-Z][0-9]{3}[A-Z]$'),
 units integer NOT NULL CHECK (units BETWEEN 1 AND 99),
 billed integer NOT NULL CHECK (billed BETWEEN 1 AND 999999999),
 baseline integer NOT NULL CHECK (baseline>=0 AND baseline<billed),
 original_revision integer NOT NULL CHECK (original_revision>0),
 revision integer NOT NULL CHECK (revision BETWEEN original_revision AND 99999),
 paid integer NOT NULL CHECK (paid BETWEEN 0 AND 999999999),
 outcome text NOT NULL CHECK (outcome IN ('rejected','adjusted','paid','void')),
 remit text NOT NULL CHECK (remit='' OR (remit ~ '^R-[A-F0-9]{4,16}$' AND remit !~ '[0-9]{10}')),
 due_on date NOT NULL,
 opened_at timestamptz NOT NULL DEFAULT now(),
 acknowledged_at timestamptz,
 closed_at timestamptz,
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 UNIQUE(practice_id,physician_id,visit,line)
);
CREATE INDEX audit_recovery_queue ON private.audit_recovery(practice_id,assignee_id,due_on) WHERE closed_at IS NULL;
CREATE INDEX audit_recovery_month ON private.audit_recovery(practice_id,physician_id,service_day);
ALTER TABLE private.audit_recovery ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_audit_line ON private.audit_recovery TO authenticated
 USING (physician_id=auth.uid() AND EXISTS (
 SELECT FROM private.preferred_practice(auth.uid()) p WHERE p.id=practice_id AND p.member_role IN ('owner','admin','provider')));
GRANT SELECT,INSERT ON private.audit_recovery TO authenticated;
GRANT UPDATE (assignee_id,acknowledged_at,closed_at,version,due_on,revision,paid,outcome,remit) ON private.audit_recovery TO authenticated;

-- Separate consent for named monthly financial totals. Rejoining invalidates consent.
CREATE TABLE private.billing_metric_sharing (
 practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
 physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
 joined_at timestamptz NOT NULL,
 PRIMARY KEY(practice_id,physician_id)
);
ALTER TABLE private.billing_metric_sharing ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.billing_metric_sharing FROM PUBLIC,anon,authenticated;
