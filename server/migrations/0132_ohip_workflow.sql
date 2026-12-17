-- The original ledger remains the source of batch identity and claim status.
-- Reviewed local claims have a single current row and immutable attempts.
CREATE TABLE private.ohip_books (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  schedule jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ohip_current_book ON private.ohip_books(physician_id,practice_id,id DESC);

CREATE TABLE private.ohip_reviews (
  claim_id uuid PRIMARY KEY REFERENCES public.ohip_claims ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices,
  note_id uuid NOT NULL REFERENCES public.patient_notes ON DELETE CASCADE,
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  service_day date NOT NULL,
  source_hash text NOT NULL,
  review jsonb NOT NULL,
  total_cents integer NOT NULL CHECK(total_cents>=0),
  paid_cents integer NOT NULL DEFAULT 0 CHECK(paid_cents>=0),
  carried_fee integer NOT NULL DEFAULT 0 CHECK(carried_fee>=0),
  carried_paid integer NOT NULL DEFAULT 0 CHECK(carried_paid>=0),
  correction_due date,
  UNIQUE(physician_id,note_id)
);

CREATE TABLE private.ohip_attempts (
  batch_id uuid NOT NULL REFERENCES public.ohip_claim_batches ON DELETE CASCADE,
  claim_id uuid NOT NULL REFERENCES public.ohip_claims ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  position integer NOT NULL CHECK(position>0),
  payload jsonb NOT NULL,
  review jsonb NOT NULL,
  PRIMARY KEY(batch_id,claim_id),
  UNIQUE(batch_id,position)
);
CREATE INDEX ohip_history ON private.ohip_attempts(claim_id);

-- A later adjustment is a new entry. Each one is the full result of one
-- attempt, never a delta and never an edit of the original file.
CREATE TABLE private.ohip_advice (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  batch_id uuid NOT NULL,
  claim_id uuid NOT NULL,
  reference text NOT NULL,
  reported_on date NOT NULL,
  lines jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(batch_id,claim_id) REFERENCES private.ohip_attempts ON DELETE CASCADE,
  UNIQUE(batch_id,claim_id,reference)
);

ALTER TABLE private.ohip_books ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.ohip_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.ohip_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.ohip_advice ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_books ON private.ohip_books TO authenticated USING(physician_id=auth.uid());
CREATE POLICY own_reviews ON private.ohip_reviews TO authenticated USING(physician_id=auth.uid());
CREATE POLICY own_attempts ON private.ohip_attempts TO authenticated USING(physician_id=auth.uid());
CREATE POLICY own_advice ON private.ohip_advice TO authenticated USING(physician_id=auth.uid());
GRANT SELECT,INSERT ON private.ohip_books,private.ohip_reviews,private.ohip_attempts,private.ohip_advice TO authenticated;
GRANT UPDATE ON private.ohip_reviews TO authenticated;
GRANT USAGE ON SEQUENCE private.ohip_books_id_seq,private.ohip_advice_id_seq TO authenticated;

-- Legacy claim creation also takes the visit lock. Never let it bypass the
-- review path by opening a second claim on a managed visit.
CREATE OR REPLACE FUNCTION private.guard_parallel_claim() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.note_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('account:' || NEW.note_id::text));
  IF EXISTS(SELECT 1 FROM private.visit_accounts a WHERE a.physician_id=NEW.physician_id
      AND a.note_id=NEW.note_id AND a.stage<>'rejected')
    OR EXISTS(SELECT 1 FROM private.ohip_reviews r WHERE r.physician_id=NEW.physician_id
      AND r.note_id=NEW.note_id AND r.claim_id<>NEW.id) THEN
    RAISE EXCEPTION 'Existing visit billing decision' USING ERRCODE='23505';
  END IF;
  RETURN NEW;
END;
$$;
