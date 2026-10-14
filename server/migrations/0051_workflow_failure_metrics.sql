ALTER TABLE public.pilot_metric_events DROP CONSTRAINT pilot_metric_events_event_check;
ALTER TABLE public.pilot_metric_events ADD CONSTRAINT pilot_metric_events_event_check CHECK(event IN (
  'recording_started','recording_failed','transcription_failed','transcription_recovered',
  'note_drafted','note_attached','note_approved','note_rejected','problem_reported',
  'pdf_export_failed','pdf_save_failed','pdf_save_conflict'
));
