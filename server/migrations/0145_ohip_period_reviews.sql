-- Statement figures are supplemental, never create a claim or change a service outcome.
CREATE TABLE private.ohip_statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  paid_on date NOT NULL,
  program text NOT NULL CHECK (program IN ('capitation','premium','shadow','incentive')),
  reference text NOT NULL CHECK (reference ~ '^[A-Za-z0-9._/-]{1,48}$'),
  expected integer NOT NULL CHECK (expected BETWEEN 0 AND 999999999),
  actual integer NOT NULL CHECK (actual BETWEEN 0 AND 999999999),
  created_at timestamptz NOT NULL DEFAULT now(),
  reversed_at timestamptz
);
CREATE UNIQUE INDEX ohip_active_statement ON private.ohip_statements
  (physician_id,practice_id,program,lower(reference)) WHERE reversed_at IS NULL;

-- Immutable month reviews. New information requires another review of the same month.
CREATE TABLE private.ohip_period_reviews (
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  month_start date NOT NULL CHECK (extract(day FROM month_start)=1),
  version integer NOT NULL CHECK (version>0),
  snapshot jsonb NOT NULL,
  fingerprint text NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (physician_id,practice_id,month_start,version)
);
ALTER TABLE private.ohip_statements ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.ohip_period_reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_ohip_statements ON private.ohip_statements TO authenticated
  USING (physician_id=auth.uid() AND EXISTS (SELECT FROM private.preferred_practice(auth.uid()) p
    WHERE p.id=practice_id AND p.member_role IN ('owner','admin','provider') AND p.country='CA'));
CREATE POLICY own_ohip_period_reviews ON private.ohip_period_reviews TO authenticated
  USING (physician_id=auth.uid() AND EXISTS (SELECT FROM private.preferred_practice(auth.uid()) p
    WHERE p.id=practice_id AND p.member_role IN ('owner','admin','provider') AND p.country='CA'));
GRANT SELECT,INSERT ON private.ohip_statements,private.ohip_period_reviews TO authenticated;
GRANT UPDATE(reversed_at) ON private.ohip_statements TO authenticated;
