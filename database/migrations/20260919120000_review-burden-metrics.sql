-- Closed numeric/enum summaries only; never store text or template headings.
ALTER TABLE public.pilot_metric_events
  ADD COLUMN edited_sections integer CHECK (edited_sections BETWEEN 0 AND 31),
  ADD COLUMN format_change text CHECK (format_change IN ('bullets','prose')),
  ADD COLUMN length_change text CHECK (length_change IN ('shorter','longer'));
COMMENT ON COLUMN public.pilot_metric_events.edited_sections IS
  'AI draft vs signed text: bit 1 Subjective, 2 Objective, 4 Assessment, 8 Plan, 16 other/unclassified. An edit is not necessarily a clinical correction.';
COMMENT ON COLUMN public.pilot_metric_events.duration_ms IS
  'For note_approved, active review milliseconds in the final browser visit only, stopping after 30 seconds idle and while hidden/unfocused. Not total lifetime editing time.';
