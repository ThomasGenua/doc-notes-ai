-- The reading a clinical alert was raised for, so that dismissing one sticks.
--
-- generateAlerts() (src/hooks/useClinicalAlerts.tsx) raises an alert per
-- patient for a recent abnormal vital, overdue immunization or abnormal lab.
-- It only knew which alerts were OPEN, so a clinician's dismissal lasted until
-- the next dashboard visit, where the same still-recent reading raised it
-- again. With the reading recorded, a reading that has had an alert - open or
-- dismissed - never raises another; a new abnormal reading still does.
--
-- Nullable and additive: the running application keeps working against it.
-- Alerts raised before this column existed carry no reading, so each of those
-- can come back once more after being dismissed.
--
-- No foreign key: the source is a row of vitals, immunizations or lab_results
-- depending on alert_type, and deleting a reading should not delete the record
-- that a clinician was alerted to it.

ALTER TABLE public.clinical_alerts ADD COLUMN IF NOT EXISTS source_id uuid;

COMMENT ON COLUMN public.clinical_alerts.source_id IS
  'The vitals, immunizations or lab_results row (by alert_type) this alert was raised for. generateAlerts() raises no second alert for a reading that already has one, open or dismissed, so a dismissal stands until a new abnormal reading arrives. NULL for alerts raised before the column existed and for kinds with no single source row.';

CREATE INDEX IF NOT EXISTS clinical_alerts_source_idx
  ON public.clinical_alerts (physician_id, source_id)
  WHERE source_id IS NOT NULL;
