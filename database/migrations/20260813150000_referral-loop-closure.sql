-- Closes the loop on a referral: records that a report came back, and that the
-- referring physician actually reviewed it.
--
-- Until now `referrals.status` was a free-text field a clinician moved by hand
-- through pending -> sent -> scheduled -> completed. Nothing distinguished "I
-- marked this sent" from "the specialist actually has it", and nothing
-- recorded whether a consult report ever came back or whether anyone read it.
-- A referral that a patient never attended and a referral whose report sat
-- unread for six months looked identical: both just said "sent". That is the
-- literature's own name for the failure — a referral that never closes the
-- loop is indistinguishable, on this screen, from one that is quietly fine.
--
-- Four columns, each a real event rather than a status label:
--
--   sent_at              stamped by the trigger below the moment status first
--                         moves to 'sent', not editable by hand. It is the
--                         clock an overdue calculation reads, and a clock a
--                         clinician can reset by re-picking the same dropdown
--                         value would not be one.
--   report_received_at   when the consult report arrived. Set by a person; a
--                         report does not detect its own arrival.
--   report_summary       what the report said, for the referring physician who
--                         has to act on it without re-opening the specialist's
--                         letter every time.
--   report_document_id   optional link to the actual letter/report in
--                         patient_documents, when one was scanned or attached.
--                         ON DELETE SET NULL: deleting the document must not
--                         delete the referral or the fact that a report existed.
--   acknowledged_at       when the referring physician reviewed the report and
--                         closed the loop. This is the event that matters
--                         clinically — a report that arrived and was never
--                         looked at is a result nobody acted on.
--
-- The CHECK constraint is the one invariant worth enforcing in the database
-- rather than only in the UI: a report cannot be acknowledged before it
-- arrived. The UI already orders the two actions, but a constraint holds even
-- for a write that reaches Postgres by another path.

ALTER TABLE public.referrals
  ADD COLUMN IF NOT EXISTS sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS report_received_at timestamptz,
  ADD COLUMN IF NOT EXISTS report_summary text,
  ADD COLUMN IF NOT EXISTS report_document_id uuid REFERENCES public.patient_documents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS acknowledged_at timestamptz;

ALTER TABLE public.referrals
  DROP CONSTRAINT IF EXISTS referrals_acknowledged_after_report;
ALTER TABLE public.referrals
  ADD CONSTRAINT referrals_acknowledged_after_report
  CHECK (acknowledged_at IS NULL OR report_received_at IS NOT NULL);

COMMENT ON COLUMN public.referrals.sent_at IS
  'Stamped by referrals_stamp_sent_at() on the first transition into status=sent. Not directly writable — see the trigger below.';
COMMENT ON COLUMN public.referrals.report_received_at IS
  'When the consult report arrived. Null means still outstanding.';
COMMENT ON COLUMN public.referrals.report_summary IS
  'What the report said, entered by the referring physician on receipt.';
COMMENT ON COLUMN public.referrals.report_document_id IS
  'Optional link to the scanned/attached report in patient_documents.';
COMMENT ON COLUMN public.referrals.acknowledged_at IS
  'When the referring physician reviewed the report and closed the loop. This, not status, is the field that means the referral is actually done.';

-- Stamps sent_at itself so the overdue clock cannot be reset by re-selecting
-- "Sent" in the status dropdown, and so a future write path that updates
-- status directly in SQL still gets a correct timestamp instead of a missing
-- one. Re-fires (overwrites) on every fresh transition into 'sent' — a
-- referral that bounces (sent -> scheduled -> sent again after a reschedule)
-- should measure "how long since it was last sent", not "since it was first
-- created".
CREATE OR REPLACE FUNCTION public.referrals_stamp_sent_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'sent' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'sent') THEN
    NEW.sent_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS referrals_stamp_sent_at ON public.referrals;
CREATE TRIGGER referrals_stamp_sent_at
  BEFORE INSERT OR UPDATE ON public.referrals
  FOR EACH ROW EXECUTE FUNCTION public.referrals_stamp_sent_at();
