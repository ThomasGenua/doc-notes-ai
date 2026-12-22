-- 0142 granted ALL on the new draft table to service_role. Keep ordinary
-- draft operations and remove privileges outside that workflow. In particular,
-- TRUNCATE bypasses ownership policies and affects every clinician's drafts.
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.new_note_drafts FROM service_role;
