-- Backs the realtime subsystem (server/src/realtime), which replaces previous hosted database platform
-- Realtime's postgres_changes for exactly the three tables the frontend
-- actually subscribes to: clinical_alerts, tasks, appointments. This is an
-- allowlist, not a general mechanism — the same "nothing is exposed unless
-- explicitly decided" posture as authz/policies.ts, and for the same reason:
-- an arbitrary table/filter subscription is another surface a caller's scope
-- has to be checked against, so only what is actually used gets a trigger.
--
-- Payload is deliberately minimal (table, operation, id, physician_id) rather
-- than the full row: NOTIFY payloads are capped at 8000 bytes by Postgres, and
-- several of these tables have unbounded text columns that could exceed it.
-- The server re-fetches the full row after receiving the notification, scoped
-- through the same authz/policies.ts rules the REST endpoints use — so a
-- push is authorized exactly as a pull would be, not by a separate rule that
-- could drift from it.

CREATE OR REPLACE FUNCTION public.notify_app_change()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  row_id uuid;
  physician uuid;
BEGIN
  row_id := COALESCE((to_jsonb(NEW)->>'id')::uuid, (to_jsonb(OLD)->>'id')::uuid);
  physician := COALESCE((to_jsonb(NEW)->>'physician_id')::uuid, (to_jsonb(OLD)->>'physician_id')::uuid);

  PERFORM pg_notify(
    'app_changes',
    jsonb_build_object(
      'table', TG_TABLE_NAME,
      'operation', TG_OP,
      'id', row_id,
      'physician_id', physician
    )::text
  );

  RETURN COALESCE(NEW, OLD);
END $$;

DROP TRIGGER IF EXISTS notify_clinical_alerts_change ON public.clinical_alerts;
CREATE TRIGGER notify_clinical_alerts_change
  AFTER INSERT ON public.clinical_alerts
  FOR EACH ROW EXECUTE FUNCTION public.notify_app_change();

DROP TRIGGER IF EXISTS notify_tasks_change ON public.tasks;
CREATE TRIGGER notify_tasks_change
  AFTER INSERT ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.notify_app_change();

DROP TRIGGER IF EXISTS notify_appointments_change ON public.appointments;
CREATE TRIGGER notify_appointments_change
  AFTER INSERT OR UPDATE OR DELETE ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.notify_app_change();
