-- Every release/unrelease/print authorization is an event. Only the exact
-- content review is deduplicated; repeated release cycles must remain visible.
DO $$ DECLARE constraint_name text; BEGIN
  FOR constraint_name IN SELECT conname FROM pg_constraint
    WHERE conrelid='public.patient_instruction_reviews'::regclass AND contype='u'
  LOOP
    EXECUTE format('ALTER TABLE public.patient_instruction_reviews DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;
CREATE UNIQUE INDEX instruction_review_once_per_content
  ON public.patient_instruction_reviews(instruction_id, physician_id, content_hash)
  WHERE action='reviewed';
COMMENT ON COLUMN public.patient_instruction_reviews.action IS
  'printed records authorization to open browser print, not proof of physical printing. released records an internal flag, not proof of patient delivery.';
