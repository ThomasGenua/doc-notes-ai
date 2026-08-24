-- Safety constraints for the two clinic-day workflows in the pilot.

-- ---------------------------------------------------------------------------
-- Vitals: impossible values are rejected at the database boundary, not only
-- by the form. NOT VALID preserves any legacy rows that predate validation
-- while PostgreSQL still enforces each constraint for new and changed rows.
-- ---------------------------------------------------------------------------

ALTER TABLE public.vitals
  ADD COLUMN measurement_source text NOT NULL DEFAULT 'manual',
  ADD COLUMN critical_warning_acknowledged boolean NOT NULL DEFAULT false;

ALTER TABLE public.vitals
  ADD CONSTRAINT vitals_measurement_source_check
    CHECK (measurement_source IN ('manual', 'device', 'imported')) NOT VALID,
  ADD CONSTRAINT vitals_bp_pair_check
    CHECK (
      (blood_pressure_systolic IS NULL) = (blood_pressure_diastolic IS NULL)
    ) NOT VALID,
  ADD CONSTRAINT vitals_systolic_plausible_check
    CHECK (blood_pressure_systolic IS NULL OR blood_pressure_systolic BETWEEN 40 AND 300) NOT VALID,
  ADD CONSTRAINT vitals_diastolic_plausible_check
    CHECK (blood_pressure_diastolic IS NULL OR blood_pressure_diastolic BETWEEN 20 AND 200) NOT VALID,
  ADD CONSTRAINT vitals_bp_order_check
    CHECK (
      blood_pressure_systolic IS NULL
      OR blood_pressure_diastolic IS NULL
      OR blood_pressure_systolic > blood_pressure_diastolic
    ) NOT VALID,
  ADD CONSTRAINT vitals_heart_rate_plausible_check
    CHECK (heart_rate IS NULL OR heart_rate BETWEEN 20 AND 250) NOT VALID,
  ADD CONSTRAINT vitals_temperature_plausible_check
    CHECK (temperature IS NULL OR temperature BETWEEN 25 AND 45) NOT VALID,
  ADD CONSTRAINT vitals_weight_plausible_check
    CHECK (weight IS NULL OR weight BETWEEN 0.5 AND 500) NOT VALID,
  ADD CONSTRAINT vitals_height_plausible_check
    CHECK (height IS NULL OR height BETWEEN 20 AND 250) NOT VALID,
  ADD CONSTRAINT vitals_oxygen_plausible_check
    CHECK (oxygen_saturation IS NULL OR oxygen_saturation BETWEEN 50 AND 100) NOT VALID,
  ADD CONSTRAINT vitals_respiratory_rate_plausible_check
    CHECK (respiratory_rate IS NULL OR respiratory_rate BETWEEN 4 AND 80) NOT VALID,
  ADD CONSTRAINT vitals_has_measurement_check
    CHECK (
      blood_pressure_systolic IS NOT NULL
      OR heart_rate IS NOT NULL
      OR temperature IS NOT NULL
      OR weight IS NOT NULL
      OR height IS NOT NULL
      OR oxygen_saturation IS NOT NULL
      OR respiratory_rate IS NOT NULL
    ) NOT VALID,
  ADD CONSTRAINT vitals_critical_warning_acknowledged_check
    CHECK (
      critical_warning_acknowledged
      OR NOT (
        (blood_pressure_systolic IS NOT NULL AND (blood_pressure_systolic >= 180 OR blood_pressure_systolic < 80))
        OR (blood_pressure_diastolic IS NOT NULL AND (blood_pressure_diastolic >= 120 OR blood_pressure_diastolic < 40))
        OR (heart_rate IS NOT NULL AND (heart_rate < 40 OR heart_rate > 150))
        OR (temperature IS NOT NULL AND (temperature < 35 OR temperature >= 40))
        OR (oxygen_saturation IS NOT NULL AND oxygen_saturation < 90)
        OR (respiratory_rate IS NOT NULL AND (respiratory_rate < 8 OR respiratory_rate > 30))
      )
    ) NOT VALID;

COMMENT ON COLUMN public.vitals.measurement_source IS
  'How this set entered the chart: manual, device, or imported.';
COMMENT ON COLUMN public.vitals.critical_warning_acknowledged IS
  'True when the clinician verified a possible but critical-range value before saving.';

-- ---------------------------------------------------------------------------
-- Scheduling: permit an intentional overbook only when the clinician records
-- the override flag. A transaction-scoped advisory lock serializes bookings
-- for one clinician so two simultaneous requests cannot both see an empty slot.
-- ---------------------------------------------------------------------------

ALTER TABLE public.appointments
  ADD COLUMN overlap_override boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.enforce_appointment_conflict()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IN ('cancelled', 'no-show') OR NEW.overlap_override THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.physician_id::text, 0));

  IF EXISTS (
    SELECT 1
      FROM public.appointments a
     WHERE a.physician_id = NEW.physician_id
       AND a.id <> NEW.id
       AND a.status NOT IN ('cancelled', 'no-show')
       AND tstzrange(
             a.scheduled_at,
             a.scheduled_at + make_interval(mins => a.duration_minutes),
             '[)'
           )
           && tstzrange(
             NEW.scheduled_at,
             NEW.scheduled_at + make_interval(mins => NEW.duration_minutes),
             '[)'
           )
  ) THEN
    RAISE EXCEPTION 'appointment overlaps an existing booking'
      USING ERRCODE = '23P01';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.enforce_appointment_conflict() FROM PUBLIC;

DROP TRIGGER IF EXISTS enforce_appointment_conflict_on_write ON public.appointments;
CREATE TRIGGER enforce_appointment_conflict_on_write
  BEFORE INSERT OR UPDATE OF physician_id, scheduled_at, duration_minutes, status, overlap_override
  ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_appointment_conflict();

COMMENT ON COLUMN public.appointments.overlap_override IS
  'True only when the clinician explicitly acknowledged an intentional overlapping appointment.';

-- `/ops/status` groups the recent failures without exposing their addresses.
-- Keep that 15-minute security check off the 90-day login-attempt heap.
CREATE INDEX IF NOT EXISTS login_attempts_failed_time_address_idx
  ON public.login_attempts (created_at DESC, ip_address)
  WHERE succeeded = false;
