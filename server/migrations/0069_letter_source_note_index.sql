-- Look up the drafts and saved copies started from one note without scanning
-- every letter on the chart. The index does not copy note text into the list.

CREATE INDEX IF NOT EXISTS chart_letter_drafts_source_note
  ON public.chart_letter_drafts (physician_id, patient_id, source_note_id, updated_at DESC, id DESC)
  WHERE state = 'active' AND source_note_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS chart_letters_source_note
  ON public.chart_letters (physician_id, patient_id, source_note_id, created_at DESC, id DESC)
  WHERE source_note_id IS NOT NULL
    AND kind IN ('referral_letter', 'work_note');
