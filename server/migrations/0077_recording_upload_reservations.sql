-- Durable working-audio references exist BEFORE a signed upload is issued.
-- Deliberately no cascading account/recording FK: outstanding PUT signatures
-- can outlive a deleted account or chart. The private cleanup ledger must retain
-- the opaque owner/key until the signature expires and deletion is confirmed.
CREATE TABLE public.recording_upload_reservations (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL,
  recording_id uuid NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 0 AND 4095),
  object_key text NOT NULL UNIQUE,
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  byte_size integer NOT NULL CHECK (byte_size BETWEEN 46 AND 67108864),
  duration_seconds integer NOT NULL CHECK (duration_seconds BETWEEN 0 AND 86400),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','verified','retired','deleted')),
  signed_until timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  deleted_at timestamptz,
  last_cleanup_at timestamptz,
  UNIQUE(recording_id, position),
  CHECK (object_key = physician_id::text || '/recordings/' || recording_id::text || '/' || id::text || '.wav')
);
CREATE INDEX recording_upload_owner ON public.recording_upload_reservations(physician_id, recording_id);
CREATE INDEX recording_upload_cleanup ON public.recording_upload_reservations(state, signed_until);
ALTER TABLE public.recording_upload_reservations ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_recording_upload_reservations ON public.recording_upload_reservations TO authenticated
  USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());
GRANT SELECT, INSERT, UPDATE ON public.recording_upload_reservations TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.recording_upload_reservations TO service_role;

-- The table is intentionally absent from the generic data API. Once managed,
-- pointers, duration and closure must go through the locked recording service.
-- A stale tab cannot replace a server-owned list with a client snapshot.
CREATE FUNCTION public.guard_managed_recording_write() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF (NEW.segment_keys IS DISTINCT FROM OLD.segment_keys
      OR NEW.duration_seconds IS DISTINCT FROM OLD.duration_seconds
      OR NEW.status IS DISTINCT FROM OLD.status
      OR NEW.updated_at IS DISTINCT FROM OLD.updated_at)
    AND current_setting('app.recording_upload_write', true) IS DISTINCT FROM 'on'
    AND EXISTS (SELECT 1 FROM public.recording_upload_reservations u WHERE u.recording_id = OLD.id)
  THEN
    RAISE EXCEPTION 'Managed recording audio must use the recording service' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_managed_recording_write BEFORE UPDATE ON public.encounter_recordings
  FOR EACH ROW EXECUTE FUNCTION public.guard_managed_recording_write();
