-- current_setting(..., true) returns NULL when the GUC is unset.
-- NULL = 'on' is NULL, and IF NOT NULL is skipped, which allowed deletes of
-- patients and signed notes. Coalesce so the trigger actually refuses.

CREATE OR REPLACE FUNCTION public.destructive_purge_allowed()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE(current_setting('app.allow_destructive_purge', true), '') = 'on';
$$;

REVOKE ALL ON FUNCTION public.destructive_purge_allowed() FROM PUBLIC;
