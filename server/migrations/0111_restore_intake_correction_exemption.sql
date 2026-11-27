-- 0107 redefined guard_intake_identity to make the new fax columns immutable,
-- and in doing so replaced the state rule with a flat `OLD.state<>'held'`.
-- The rule it replaced was not flat: 0059 allowed exactly one transition,
-- filed -> held, and only when the filing-correction workflow had set
-- app.document_correction_write. Dropping that exemption made withdrawing an
-- incorrectly filed copy impossible, which is the whole point of the correction
-- workflow. The Linux database job caught it: "withdraws an incorrect copy ...
-- permits fresh verified refiling" failed with 42501.
--
-- This restores the exemption and keeps every clause 0107 added. The\n-- exemption is wrapped in coalesce: current_setting() is NULL when unset, and\n-- NOT (true AND NULL) is NULL, which an IF treats as false - the guard would\n-- then wave the transition through. coalesce makes the unset case a refusal.

BEGIN;

CREATE OR REPLACE FUNCTION public.guard_intake_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id<>OLD.id OR NEW.physician_id<>OLD.physician_id OR NEW.source_path<>OLD.source_path OR NEW.source_hash<>OLD.source_hash OR NEW.source_etag<>OLD.source_etag OR NEW.page_count IS DISTINCT FROM OLD.page_count OR NEW.version<>OLD.version+1
     OR (OLD.state<>'held' AND NOT coalesce(OLD.state='filed' AND NEW.state='held' AND current_setting('app.document_correction_write',true)='on', false))
     OR NEW.source<>OLD.source OR NEW.source_ref IS DISTINCT FROM OLD.source_ref
     OR NEW.sender_fax IS DISTINCT FROM OLD.sender_fax
     OR NEW.received_at IS DISTINCT FROM OLD.received_at
     OR NEW.source_meta IS DISTINCT FROM OLD.source_meta
     OR NEW.duplicate_of_intake_id IS DISTINCT FROM OLD.duplicate_of_intake_id THEN
    RAISE EXCEPTION 'intake identity and completed intake are immutable' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;

COMMIT;
