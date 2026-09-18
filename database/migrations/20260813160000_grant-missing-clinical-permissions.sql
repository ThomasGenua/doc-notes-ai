-- Grants the permissions VIEW_PERMISSIONS has needed for a long time and
-- role_permissions never caught up to.
--
-- role_permissions was seeded once, in the migration that introduced it
-- (20260218134427), against the sidebar's permission set at that moment:
-- view/edit/delete patients and notes, billing, and four admin-only
-- permissions. src/hooks/useRoleAccess.tsx's VIEW_PERMISSIONS map has grown to
-- 25 distinct permission strings since — prescriptions, labs, vitals,
-- immunizations, documents, appointments, telehealth, tasks, reports,
-- analytics, templates, reminders, practice management — as the views
-- themselves were built. Nobody extended the grants to match.
--
-- The result: every account, including a freshly registered physician with no
-- explicit role — the app's primary persona, and the one useRoleAccess's own
-- comment calls out by name ("Default: treat authenticated users as
-- physicians") — falls back to the 'physician' row in this table and finds
-- most of the clinical application permission-gated shut. Prescriptions, lab
-- orders, vitals, immunizations, the appointment calendar: all unreachable,
-- not because the feature is broken, but because nothing ever granted access
-- to it. This was never caught because the two areas the existing E2E suite
-- exercises — patients and notes — are exactly the two that were granted in
-- the original seed.
--
-- Scoped per role by evident purpose, the same way the original seed was:
--
--   physician / admin  the full clinical + practice set. A solo physician is
--                       the base case this application is built around, and
--                       admin already carries strictly more (manage_roles,
--                       manage_staff, admin_settings, view_audit_log) so it
--                       should never see less clinically than physician does.
--   nurse               the clinical read set a nurse needs to do the job —
--                       appointments, tasks, prescriptions, labs, vitals,
--                       immunizations, documents — without edit_prescriptions
--                       (prescribing is a physician action) or the
--                       practice-management permissions.
--   front_desk          scheduling: view_appointments, view_tasks. Already
--                       has view_patients/edit_patients from the original seed.
--   billing             view_reports, for reconciliation. Already has
--                       view_patients/manage_billing, which alone gates every
--                       billing screen (see VIEW_PERMISSIONS).
--
-- ON CONFLICT DO NOTHING: role_permissions has a UNIQUE(role, permission)
-- constraint, so this is safe to run against a database that already carries
-- some of these rows by another path.
INSERT INTO public.role_permissions (role, permission) VALUES
  ('physician', 'view_appointments'), ('physician', 'view_telehealth'), ('physician', 'view_tasks'),
  ('physician', 'view_prescriptions'), ('physician', 'edit_prescriptions'),
  ('physician', 'view_labs'), ('physician', 'view_vitals'), ('physician', 'view_immunizations'),
  ('physician', 'view_documents'), ('physician', 'manage_practice'), ('physician', 'view_reports'),
  ('physician', 'manage_reminders'), ('physician', 'manage_templates'), ('physician', 'view_analytics'),

  ('admin', 'view_appointments'), ('admin', 'view_telehealth'), ('admin', 'view_tasks'),
  ('admin', 'view_prescriptions'), ('admin', 'edit_prescriptions'),
  ('admin', 'view_labs'), ('admin', 'view_vitals'), ('admin', 'view_immunizations'),
  ('admin', 'view_documents'), ('admin', 'manage_practice'), ('admin', 'view_reports'),
  ('admin', 'manage_reminders'), ('admin', 'manage_templates'), ('admin', 'view_analytics'),

  ('nurse', 'view_appointments'), ('nurse', 'view_tasks'), ('nurse', 'view_prescriptions'),
  ('nurse', 'view_labs'), ('nurse', 'view_vitals'), ('nurse', 'view_immunizations'),
  ('nurse', 'view_documents'),

  ('front_desk', 'view_appointments'), ('front_desk', 'view_tasks'),

  ('billing', 'view_reports')
ON CONFLICT (role, permission) DO NOTHING;
