-- Dismisses the duplicate clinical alerts the dashboard created before the hook fix (main #149, ported to live).
--
-- useClinicalAlerts.generateAlerts() decided "already alerted?" from React
-- state that was still empty when ClinicalAlertsWidget called it on mount, so
-- every dashboard visit inserted another copy of each abnormal-vital,
-- overdue-immunization and abnormal-lab alert. One end-to-end run left 81
-- identical open alerts for a single patient. The code no longer does this;
-- this clears what it already did.
--
-- Deliberately narrow:
--   * only the three kinds generateAlerts() writes, with the exact titles it
--     writes them under. Drug-allergy acknowledgements come from
--     create_prescription_with_override, one per override, and two identical
--     ones are two real events;
--   * only open alerts whose patient, kind, title AND description all match:
--     a copy with nothing different in it tells a clinician nothing new;
--   * the oldest of each set stays open, so the alert still shows when the
--     condition was first flagged;
--   * dismissed, not deleted - the same state a clinician's own dismissal
--     leaves, and reversible. Every row this touches gets dismissed_at equal to
--     this migration's applied_at (same transaction, same now()), so
--
--       UPDATE public.clinical_alerts
--          SET is_dismissed = false, dismissed_at = NULL
--        WHERE dismissed_at = (SELECT applied_at FROM public.schema_migrations
--                               WHERE name = 'server/0013_dismiss_duplicate_clinical_alerts.sql');
--
--     puts them back.
--
-- Idempotent: a re-run finds at most one open alert per set and changes nothing.
-- Ported from main 0018 (#150); columns verified against live database/migrations
-- (clinical_alerts: physician_id, patient_id, alert_type, title, description,
-- is_dismissed, dismissed_at, created_at).

WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY physician_id, patient_id, alert_type, title, COALESCE(description, '')
           ORDER BY created_at, id
         ) AS copy
    FROM public.clinical_alerts
   WHERE NOT is_dismissed
     AND patient_id IS NOT NULL
     AND (alert_type, title) IN (
       ('abnormal-vital', 'Abnormal Vital Signs'),
       ('overdue-immunization', 'Overdue Immunization'),
       ('lab-abnormal', 'Abnormal Lab Result')
     )
)
UPDATE public.clinical_alerts AS a
   SET is_dismissed = true,
       dismissed_at = now()
  FROM ranked
 WHERE a.id = ranked.id
   AND ranked.copy > 1;
