-- A follow-up concerns one submitted file position. A corrected claim can
-- appear in several files, each with its own reports and correspondence.
CREATE TABLE private.ohip_followups (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  batch_id uuid NOT NULL,
  claim_id uuid NOT NULL,
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  advice_id bigint REFERENCES private.ohip_advice ON DELETE CASCADE,
  stage text NOT NULL CHECK (stage IN ('planned','sent','closed')),
  next_day date,
  reference text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(batch_id,claim_id) REFERENCES private.ohip_attempts ON DELETE CASCADE,
  CHECK ((stage = 'closed') = (next_day IS NULL)),
  CHECK ((stage = 'sent') = (reference IS NOT NULL)),
  CHECK (reference IS NULL OR reference ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$')
);
CREATE INDEX ohip_followups_latest ON private.ohip_followups(batch_id,claim_id,id DESC);
CREATE INDEX ohip_advice_latest ON private.ohip_advice(batch_id,claim_id,id DESC);

ALTER TABLE private.ohip_followups ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_ohip_followups ON private.ohip_followups TO authenticated
  USING (physician_id=auth.uid())
  WITH CHECK (physician_id=auth.uid() AND EXISTS (
    SELECT 1 FROM private.ohip_reviews r
    JOIN private.ohip_attempts a ON a.claim_id=r.claim_id AND a.physician_id=r.physician_id
    JOIN public.ohip_claim_batches b ON b.id=a.batch_id AND b.physician_id=a.physician_id
    WHERE r.claim_id=ohip_followups.claim_id AND r.practice_id=ohip_followups.practice_id
      AND r.physician_id=auth.uid() AND a.batch_id=ohip_followups.batch_id AND b.status='submitted'
      AND (ohip_followups.advice_id IS NULL OR EXISTS (
        SELECT 1 FROM private.ohip_advice d
        WHERE d.id=ohip_followups.advice_id AND d.batch_id=a.batch_id
          AND d.claim_id=a.claim_id AND d.physician_id=a.physician_id
      ))
  ));
GRANT SELECT,INSERT ON private.ohip_followups TO authenticated;
GRANT USAGE ON SEQUENCE private.ohip_followups_id_seq TO authenticated;
