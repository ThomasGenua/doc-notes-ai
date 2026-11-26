-- Human reconciliation for an ambiguous OSCAR note-write outcome.
--
-- `UNKNOWN` means GPTDoc cannot prove whether a finalized note reached OSCAR:
-- the send was claimed, then no confirmed result was recorded. Nothing may
-- resend in that state, because a second write could duplicate the note in the
-- chart. Until now there was also nowhere to record that a person had looked,
-- so an UNKNOWN row stayed ambiguous forever.
--
-- These columns are that record. They are additive: no existing row is
-- rewritten, reinterpreted or deleted, and `status` is deliberately untouched.
-- A reconciled `not_sent` row keeps `status = 'UNKNOWN'`, so the existing retry
-- guard still refuses it until a separate, explicit re-queue action exists.
ALTER TABLE public.oscar_note_syncs
  ADD COLUMN IF NOT EXISTS reconciled_at timestamptz,
  ADD COLUMN IF NOT EXISTS reconciled_by uuid,
  ADD COLUMN IF NOT EXISTS reconciliation_note text,
  ADD COLUMN IF NOT EXISTS resolution text;

-- Who resolved it. No ON DELETE action on purpose: a clinician's synchronization
-- rows cascade away with the account (physician_id), so deleting a user cannot
-- strand this reference. SET NULL would contradict the completeness constraint
-- below.
ALTER TABLE public.oscar_note_syncs DROP CONSTRAINT IF EXISTS oscar_note_syncs_reconciled_by_fkey;
ALTER TABLE public.oscar_note_syncs ADD CONSTRAINT oscar_note_syncs_reconciled_by_fkey
  FOREIGN KEY (reconciled_by) REFERENCES public.users(id);

ALTER TABLE public.oscar_note_syncs DROP CONSTRAINT IF EXISTS oscar_note_syncs_resolution_check;
ALTER TABLE public.oscar_note_syncs ADD CONSTRAINT oscar_note_syncs_resolution_check
  CHECK (resolution IS NULL OR resolution IN ('sent', 'not_sent', 'duplicate', 'abandoned'));

-- The operator's note is the evidence that a human checked the chart, so it can
-- never be blank. 500 characters is the API bound; the database only enforces a
-- shape, not a style.
ALTER TABLE public.oscar_note_syncs DROP CONSTRAINT IF EXISTS oscar_note_syncs_reconciliation_note_shape;
ALTER TABLE public.oscar_note_syncs ADD CONSTRAINT oscar_note_syncs_reconciliation_note_shape
  CHECK (reconciliation_note IS NULL OR length(btrim(reconciliation_note)) BETWEEN 1 AND 500);

-- A reconciliation is one act. A row with a timestamp but no resolution, or a
-- resolution nobody signed, would read as reconciled while answering nothing.
ALTER TABLE public.oscar_note_syncs DROP CONSTRAINT IF EXISTS oscar_note_syncs_reconciliation_complete;
ALTER TABLE public.oscar_note_syncs ADD CONSTRAINT oscar_note_syncs_reconciliation_complete
  CHECK (
    (reconciled_at IS NULL AND reconciled_by IS NULL AND reconciliation_note IS NULL AND resolution IS NULL)
    OR (reconciled_at IS NOT NULL AND reconciled_by IS NOT NULL AND reconciliation_note IS NOT NULL AND resolution IS NOT NULL)
  );

-- Makes the two operational questions cheap: "which UNKNOWN rows still need a
-- human, oldest first" and "how many per integration". Partial, so it holds only
-- the rows an operator can still act on.
CREATE INDEX IF NOT EXISTS oscar_note_syncs_unresolved_idx
  ON public.oscar_note_syncs ((COALESCE(last_attempt_at, created_at)))
  WHERE status = 'UNKNOWN' AND reconciled_at IS NULL;

COMMENT ON COLUMN public.oscar_note_syncs.reconciled_at IS
  'When a person recorded what they found in OSCAR for an ambiguous (UNKNOWN) write. Status is unchanged by reconciliation.';
COMMENT ON COLUMN public.oscar_note_syncs.reconciled_by IS
  'The clinician who reconciled the ambiguous write. Never a platform administrator acting on another account''s chart.';
COMMENT ON COLUMN public.oscar_note_syncs.reconciliation_note IS
  'Short operator statement of what was checked in OSCAR. Never the note body or any clinical content.';
COMMENT ON COLUMN public.oscar_note_syncs.resolution IS
  'sent | not_sent | duplicate | abandoned. Records the human finding only; it does not change status or permit a resend.';
