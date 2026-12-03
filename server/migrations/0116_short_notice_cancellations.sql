-- Existing waitlist rows do NOT imply permission to contact someone on short notice.
-- Only the seat- and schedule-checked reception service can access these records.
CREATE TABLE private.short_notice_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  waitlist_id uuid UNIQUE REFERENCES public.appointment_waitlist(id) ON DELETE SET NULL,
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  clinician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  enrolled_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  enrolled_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz,
  visit_type text NOT NULL, minutes integer NOT NULL CHECK(minutes BETWEEN 5 AND 240),
  first_day date NOT NULL,last_day date NOT NULL CHECK(last_day>=first_day),
  day_part text NOT NULL CHECK(day_part IN ('any','morning','afternoon'))
);
CREATE UNIQUE INDEX short_notice_one_entry ON private.short_notice_entries(practice_id,clinician_id,patient_id)
  WHERE ended_at IS NULL AND waitlist_id IS NOT NULL;
CREATE TABLE private.short_notice_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id uuid NOT NULL REFERENCES public.appointments(id) ON DELETE CASCADE,
  entry_id uuid NOT NULL REFERENCES private.short_notice_entries(id) ON DELETE CASCADE,
  clinician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  staff_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
  outcome text NOT NULL DEFAULT 'calling' CHECK(outcome IN ('calling','expired','released','declined','no-answer','booked')),
  recorded_at timestamptz, booking_id uuid REFERENCES public.appointments(id) DEFERRABLE INITIALLY DEFERRED,
  CHECK((outcome='booked')=(booking_id IS NOT NULL))
);
CREATE UNIQUE INDEX short_notice_slot_claim ON private.short_notice_offers(slot_id) WHERE outcome IN ('calling','booked');
CREATE UNIQUE INDEX short_notice_entry_claim ON private.short_notice_offers(entry_id) WHERE outcome IN ('calling','booked');
CREATE INDEX short_notice_live ON private.short_notice_offers(clinician_id,expires_at) WHERE outcome='calling';
REVOKE ALL ON private.short_notice_entries,private.short_notice_offers FROM PUBLIC,anon,authenticated;
ALTER TABLE private.short_notice_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.short_notice_offers ENABLE ROW LEVEL SECURITY;

-- Protect a phone offer from other booking paths, including a clinician's calendar.
-- The scheduler already serializes bookings on this exact advisory key.
CREATE FUNCTION private.respect_short_notice_hold() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.status IN ('cancelled','no-show') THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.status NOT IN ('cancelled','no-show') AND
    ROW(NEW.physician_id,NEW.scheduled_at,NEW.duration_minutes) IS NOT DISTINCT FROM ROW(OLD.physician_id,OLD.scheduled_at,OLD.duration_minutes) THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.physician_id::text,0));
  IF EXISTS (SELECT 1 FROM private.short_notice_offers o WHERE o.clinician_id=NEW.physician_id AND o.outcome='calling' AND o.expires_at>clock_timestamp()
    AND o.starts_at<NEW.scheduled_at+make_interval(mins=>NEW.duration_minutes) AND o.ends_at>NEW.scheduled_at) THEN
    RAISE EXCEPTION 'Appointment time is held for a short-notice offer' USING ERRCODE='23P01';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.respect_short_notice_hold() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER short_notice_protects_offered_slot BEFORE INSERT OR UPDATE OF scheduled_at,duration_minutes,status,physician_id ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION private.respect_short_notice_hold();
