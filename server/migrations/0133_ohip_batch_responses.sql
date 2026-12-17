-- An explicit confirmation applies to the entire original file, never individual lines.
CREATE TABLE private.ohip_acknowledgements (
  batch_id uuid PRIMARY KEY REFERENCES public.ohip_claim_batches ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('submitted','cancelled')),
  reference text NOT NULL CHECK(length(reference) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.ohip_acknowledgements ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_acknowledgements ON private.ohip_acknowledgements TO authenticated USING(physician_id=auth.uid());
GRANT SELECT,INSERT ON private.ohip_acknowledgements TO authenticated;

-- Preserve 0026 including the patient merge exception. A withdrawn,
-- explicitly unuploaded file retains its original immutable attempt records.
CREATE OR REPLACE FUNCTION public.ohip_claim_guard_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_reparent boolean := false;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'draft'     AND NEW.status = 'ready')     OR
      (OLD.status = 'ready'     AND NEW.status = 'draft')     OR
      (OLD.status = 'ready'     AND NEW.status = 'batched')   OR
      (OLD.status = 'batched'   AND NEW.status = 'submitted') OR
      (OLD.status = 'batched' AND NEW.status = 'draft' AND NEW.batch_id IS NULL AND EXISTS(
        SELECT 1 FROM private.ohip_acknowledgements k
        JOIN private.ohip_attempts a ON a.batch_id=k.batch_id AND a.physician_id=k.physician_id
        WHERE k.batch_id=OLD.batch_id AND k.physician_id=OLD.physician_id
          AND a.claim_id=OLD.id AND k.kind='cancelled'
      )) OR
      (OLD.status = 'submitted' AND NEW.status = 'paid')      OR
      (OLD.status = 'submitted' AND NEW.status = 'rejected')  OR
      (OLD.status = 'rejected'  AND NEW.status = 'draft')
    ) THEN
      RAISE EXCEPTION 'ohip_claims: % → % is not an allowed transition', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
    v_reparent := public.patient_merge_reparents_only(to_jsonb(OLD), to_jsonb(NEW));
  END IF;

  -- Frozen content once a generated file has named this claim. The check is
  -- on OLD.status so the same UPDATE cannot both leave 'batched' and edit.
  IF OLD.status IN ('batched', 'submitted', 'paid') AND (
       (NEW.patient_id               IS DISTINCT FROM OLD.patient_id AND NOT v_reparent) OR
       NEW.note_id                   IS DISTINCT FROM OLD.note_id OR
       NEW.health_number             IS DISTINCT FROM OLD.health_number OR
       NEW.version_code              IS DISTINCT FROM OLD.version_code OR
       NEW.patient_dob               IS DISTINCT FROM OLD.patient_dob OR
       NEW.payment_program           IS DISTINCT FROM OLD.payment_program OR
       NEW.payee                     IS DISTINCT FROM OLD.payee OR
       NEW.referring_provider_number IS DISTINCT FROM OLD.referring_provider_number OR
       NEW.facility_number           IS DISTINCT FROM OLD.facility_number OR
       NEW.admission_date            IS DISTINCT FROM OLD.admission_date OR
       NEW.service_location          IS DISTINCT FROM OLD.service_location OR
       NEW.items                     IS DISTINCT FROM OLD.items
     ) THEN
    RAISE EXCEPTION 'ohip_claims: a claim named by a generated file cannot be edited'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $$;
