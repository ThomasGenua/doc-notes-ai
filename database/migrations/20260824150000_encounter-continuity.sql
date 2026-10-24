-- Clinic-day continuity: a visit is one thread from the book, through the
-- scribe, to an approved note. This migration is the database half of that
-- thread — the application cannot invent it in React state.

-- ---------------------------------------------------------------------------
-- Appointments: check-in time, a closed status set, and a history table.
-- NOT VALID keeps legacy rows; new and changed rows are enforced.
-- ---------------------------------------------------------------------------

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS checked_in_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_event_reason text;

ALTER TABLE public.appointments
  ADD CONSTRAINT appointments_status_check
    CHECK (status IN (
      'scheduled',
      'confirmed',
      'checked-in',
      'in-room',
      'with-provider',
      'checkout',
      'completed',
      'cancelled',
      'no-show'
    )) NOT VALID;

CREATE OR REPLACE FUNCTION public.appointment_status_allowed(from_status text, to_status text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT from_status = to_status
      OR (from_status = 'scheduled' AND to_status IN ('confirmed', 'checked-in', 'cancelled', 'no-show'))
      OR (from_status = 'confirmed' AND to_status IN ('scheduled', 'checked-in', 'cancelled', 'no-show'))
      OR (from_status = 'checked-in' AND to_status IN ('in-room', 'with-provider', 'checkout', 'completed', 'cancelled'))
      OR (from_status = 'in-room' AND to_status IN ('with-provider', 'checkout', 'completed', 'cancelled'))
      OR (from_status = 'with-provider' AND to_status IN ('checkout', 'completed', 'cancelled'))
      OR (from_status = 'checkout' AND to_status IN ('completed', 'cancelled'));
$$;

CREATE OR REPLACE FUNCTION public.enforce_appointment_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('scheduled', 'confirmed') THEN
      RAISE EXCEPTION 'new appointments must start as scheduled or confirmed'
        USING ERRCODE = '23514';
    END IF;
  ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
    IF NOT public.appointment_status_allowed(OLD.status, NEW.status) THEN
      RAISE EXCEPTION 'invalid appointment status transition: % -> %', OLD.status, NEW.status
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.status = 'checked-in' AND NEW.checked_in_at IS NULL THEN
    NEW.checked_in_at := now();
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.enforce_appointment_status() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.appointment_status_allowed(text, text) FROM PUBLIC;

DROP TRIGGER IF EXISTS enforce_appointment_status_on_write ON public.appointments;
CREATE TRIGGER enforce_appointment_status_on_write
  BEFORE INSERT OR UPDATE OF status, checked_in_at
  ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_appointment_status();

CREATE TABLE IF NOT EXISTS public.appointment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL REFERENCES public.appointments(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL,
  event_type text NOT NULL
    CHECK (event_type IN (
      'created',
      'rescheduled',
      'cancelled',
      'checked_in',
      'completed',
      'status_changed'
    )),
  from_status text,
  to_status text,
  from_scheduled_at timestamptz,
  to_scheduled_at timestamptz,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS appointment_events_appointment_id_created_at_idx
  ON public.appointment_events (appointment_id, created_at);

ALTER TABLE public.appointment_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Physicians can view their appointment events"
  ON public.appointment_events FOR SELECT
  USING (auth.uid() = physician_id);

CREATE POLICY "Physicians can insert their appointment events"
  ON public.appointment_events FOR INSERT
  WITH CHECK (auth.uid() = physician_id);

-- History must land even when a portal patient books (auth.uid() is then the
-- patient, not the physician). The writer is the migration role, which has
-- BYPASSRLS; the row still carries physician_id for later reads.
CREATE OR REPLACE FUNCTION public.log_appointment_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  kind text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.appointment_events (
      appointment_id, physician_id, event_type, to_status, to_scheduled_at, reason
    ) VALUES (
      NEW.id, NEW.physician_id, 'created', NEW.status, NEW.scheduled_at, NEW.last_event_reason
    );
    RETURN NEW;
  END IF;

  IF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    kind := 'cancelled';
  ELSIF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' THEN
    kind := 'completed';
  ELSIF NEW.status = 'checked-in' AND OLD.status IS DISTINCT FROM 'checked-in' THEN
    kind := 'checked_in';
  ELSIF NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at THEN
    kind := 'rescheduled';
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    kind := 'status_changed';
  ELSE
    RETURN NEW;
  END IF;

  INSERT INTO public.appointment_events (
    appointment_id, physician_id, event_type,
    from_status, to_status, from_scheduled_at, to_scheduled_at, reason
  ) VALUES (
    NEW.id, NEW.physician_id, kind,
    OLD.status, NEW.status, OLD.scheduled_at, NEW.scheduled_at, NEW.last_event_reason
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.log_appointment_event() FROM PUBLIC;

DROP TRIGGER IF EXISTS log_appointment_event_on_write ON public.appointments;
CREATE TRIGGER log_appointment_event_on_write
  AFTER INSERT OR UPDATE OF status, scheduled_at, last_event_reason
  ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.log_appointment_event();

GRANT SELECT, INSERT ON public.appointment_events TO authenticated;
GRANT ALL ON public.appointment_events TO service_role;

COMMENT ON TABLE public.appointment_events IS
  'Append-only history of booking, reschedule, check-in, cancel and completion.';
COMMENT ON COLUMN public.appointments.checked_in_at IS
  'When the patient was first marked checked-in. Not cleared by later status changes.';
COMMENT ON COLUMN public.appointments.last_event_reason IS
  'Write-side hint copied into appointment_events.reason for this change.';

-- ---------------------------------------------------------------------------
-- Notes: a drafted SOAP note belongs to the visit it was started from.
-- ---------------------------------------------------------------------------

ALTER TABLE public.patient_notes
  ADD COLUMN IF NOT EXISTS appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS patient_notes_appointment_id_idx
  ON public.patient_notes (appointment_id)
  WHERE appointment_id IS NOT NULL;

COMMENT ON COLUMN public.patient_notes.appointment_id IS
  'The daily-schedule visit this note was filed against, when the scribe was started from that visit.';

-- ---------------------------------------------------------------------------
-- Vitals: named patient required going forward; measurements are append-only.
-- A correction is a new row that points at the row it supersedes.
-- ---------------------------------------------------------------------------

ALTER TABLE public.vitals
  ADD COLUMN IF NOT EXISTS supersedes_id uuid REFERENCES public.vitals(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS correction_reason text;

ALTER TABLE public.vitals
  ADD CONSTRAINT vitals_patient_id_required
    CHECK (patient_id IS NOT NULL) NOT VALID,
  ADD CONSTRAINT vitals_correction_reason_check
    CHECK ((supersedes_id IS NULL) = (correction_reason IS NULL)) NOT VALID;

CREATE OR REPLACE FUNCTION public.prevent_vitals_measurement_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NEW.blood_pressure_systolic IS DISTINCT FROM OLD.blood_pressure_systolic
     OR NEW.blood_pressure_diastolic IS DISTINCT FROM OLD.blood_pressure_diastolic
     OR NEW.heart_rate IS DISTINCT FROM OLD.heart_rate
     OR NEW.temperature IS DISTINCT FROM OLD.temperature
     OR NEW.weight IS DISTINCT FROM OLD.weight
     OR NEW.height IS DISTINCT FROM OLD.height
     OR NEW.oxygen_saturation IS DISTINCT FROM OLD.oxygen_saturation
     OR NEW.respiratory_rate IS DISTINCT FROM OLD.respiratory_rate
     OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
     OR NEW.recorded_at IS DISTINCT FROM OLD.recorded_at THEN
    RAISE EXCEPTION 'vitals measurements are immutable; insert a correction row'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.prevent_vitals_measurement_update() FROM PUBLIC;

DROP TRIGGER IF EXISTS prevent_vitals_measurement_update ON public.vitals;
CREATE TRIGGER prevent_vitals_measurement_update
  BEFORE UPDATE ON public.vitals
  FOR EACH ROW EXECUTE FUNCTION public.prevent_vitals_measurement_update();

COMMENT ON COLUMN public.vitals.supersedes_id IS
  'When set, this row is a correction of an earlier reading. The earlier row is kept.';
COMMENT ON COLUMN public.vitals.correction_reason IS
  'Why the earlier reading was wrong. Required when supersedes_id is set.';
