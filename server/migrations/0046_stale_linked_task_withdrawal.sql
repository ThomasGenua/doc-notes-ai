-- Withdrawing obsolete work is not completing it. Keep the existing lifecycle
-- RPC's ownership, expected-version, reason and immutable-event requirements.
CREATE OR REPLACE FUNCTION public.guard_linked_task_progress() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status='cancelled' AND OLD.status IN ('pending','in-progress')
    AND NEW.due_date IS NOT DISTINCT FROM OLD.due_date THEN
    RETURN NEW;
  END IF;
  IF (NEW.status IS DISTINCT FROM OLD.status OR NEW.due_date IS DISTINCT FROM OLD.due_date)
    AND NOT public.clinic_link_current(OLD.id) THEN
    RAISE EXCEPTION 'review and refresh the changed source before progressing its task' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
