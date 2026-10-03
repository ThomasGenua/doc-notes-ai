-- A scanned report may have an embedded footer but no embedded clinical text.
-- An explicit full-page OCR mode avoids treating that footer as the whole page.
ALTER TABLE public.document_text_reviews ADD COLUMN extraction_mode text NOT NULL DEFAULT 'auto'
  CHECK (extraction_mode IN ('auto','ocr'));
