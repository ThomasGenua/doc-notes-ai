-- OHIP claim status is a one-way ledger, enforced where it cannot be skipped.
--
-- The RLS policies let a physician UPDATE their own claims, and the review
-- that followed pointed out what that permits: a claim already named by a
-- generated file could be patched back to 'ready' and fed through
-- /billing/ohip/batch again — a second MC EDT file for the same visit, which
-- uploaded twice is a double bill. The route cannot prevent that on its own,
-- because /data PATCH reaches the table without passing through the route.
--
-- So the transitions live in a trigger, the same layer that protects signed
-- notes. Legal moves:
--
--   draft → ready            the clinician finishes the claim
--   ready → draft            second thoughts before any file exists
--   ready → batched          /billing/ohip/batch, atomically with the ledger
--   batched → submitted      the clinician attests the GO Secure upload
--   submitted → paid         the remittance advice
--   submitted → rejected     the batch edit report / RA
--   rejected → draft         fix and resubmit — a NEW claim lifecycle for a
--                            visit the ministry refused, not a double bill
--
-- Everything else — including batched → ready, the re-file hole — is refused.
-- Content columns freeze once a file names the claim: from 'batched' onward
-- only status, disposition and batch_id may change, so the ledger's hash
-- keeps describing the claim it actually contains. rejected → draft unfreezes
-- by definition (it IS the edit path), and the new draft's next file gets a
-- fresh hash on its own ledger row.

CREATE OR REPLACE FUNCTION public.ohip_claim_guard_transition()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'draft'     AND NEW.status = 'ready')     OR
      (OLD.status = 'ready'     AND NEW.status = 'draft')     OR
      (OLD.status = 'ready'     AND NEW.status = 'batched')   OR
      (OLD.status = 'batched'   AND NEW.status = 'submitted') OR
      (OLD.status = 'submitted' AND NEW.status = 'paid')      OR
      (OLD.status = 'submitted' AND NEW.status = 'rejected')  OR
      (OLD.status = 'rejected'  AND NEW.status = 'draft')
    ) THEN
      RAISE EXCEPTION 'ohip_claims: % → % is not an allowed transition', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Frozen content once a generated file has named this claim. The check is
  -- on OLD.status so the same UPDATE cannot both leave 'batched' and edit.
  IF OLD.status IN ('batched', 'submitted', 'paid') AND (
       NEW.patient_id                IS DISTINCT FROM OLD.patient_id OR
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

DROP TRIGGER IF EXISTS ohip_claims_guard_transition ON public.ohip_claims;
CREATE TRIGGER ohip_claims_guard_transition
  BEFORE UPDATE ON public.ohip_claims
  FOR EACH ROW EXECUTE FUNCTION public.ohip_claim_guard_transition();

-- The batch ledger gets the same treatment: generated → submitted is the only
-- move, and the file's identity columns never change after the row is born.
CREATE OR REPLACE FUNCTION public.ohip_batch_guard_transition()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'generated' AND NEW.status = 'submitted') THEN
    RAISE EXCEPTION 'ohip_claim_batches: % → % is not an allowed transition', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.file_sha256      IS DISTINCT FROM OLD.file_sha256 OR
     NEW.file_name        IS DISTINCT FROM OLD.file_name OR
     NEW.batch_date       IS DISTINCT FROM OLD.batch_date OR
     NEW.batch_sequence   IS DISTINCT FROM OLD.batch_sequence OR
     NEW.claim_count      IS DISTINCT FROM OLD.claim_count OR
     NEW.total_fee_cents  IS DISTINCT FROM OLD.total_fee_cents OR
     NEW.provider_number  IS DISTINCT FROM OLD.provider_number OR
     NEW.group_number     IS DISTINCT FROM OLD.group_number THEN
    RAISE EXCEPTION 'ohip_claim_batches: a generated file''s ledger identity cannot be edited'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS ohip_claim_batches_guard_transition ON public.ohip_claim_batches;
CREATE TRIGGER ohip_claim_batches_guard_transition
  BEFORE UPDATE ON public.ohip_claim_batches
  FOR EACH ROW EXECUTE FUNCTION public.ohip_batch_guard_transition();
