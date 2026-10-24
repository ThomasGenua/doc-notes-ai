-- Phase 4: explicit OSCAR capability/health state and safe retry foundations.
-- No live note payload or vendor-specific endpoint contract is introduced.

ALTER TABLE public.oscar_provider_connections
  DROP CONSTRAINT IF EXISTS oscar_provider_connections_status_check;

ALTER TABLE public.oscar_provider_connections
  ADD CONSTRAINT oscar_provider_connections_status_check
  CHECK (status IN (
    'pending', 'connected', 'incomplete', 'revoked', 'error',
    'requires_reauth'
  ));

ALTER TABLE public.oscar_integrations
  ADD COLUMN IF NOT EXISTS time_zone text NOT NULL DEFAULT 'UTC',
  ADD COLUMN IF NOT EXISTS capabilities jsonb NOT NULL DEFAULT
    '{
      "oauth":"unverified",
      "provider":"unverified",
      "schedule":"unverified",
      "patient_exact":"unverified",
      "patient_search":"unsupported",
      "note_writeback":"unverified",
      "record_ux":"unverified"
    }'::jsonb,
  ADD COLUMN IF NOT EXISTS last_connection_test_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_connection_test_status text,
  ADD COLUMN IF NOT EXISTS last_connection_test_error_category text;

DO $$ BEGIN
  ALTER TABLE public.oscar_integrations
    ADD CONSTRAINT oscar_integrations_time_zone_check
    CHECK (length(btrim(time_zone)) BETWEEN 1 AND 80);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE public.oscar_integrations
    ADD CONSTRAINT oscar_integrations_capabilities_object_check
    CHECK (jsonb_typeof(capabilities) = 'object');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE public.oscar_integrations
    ADD CONSTRAINT oscar_integrations_connection_test_status_check
    CHECK (last_connection_test_status IS NULL OR last_connection_test_status IN ('passed', 'failed'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

UPDATE public.oscar_integrations
   SET capabilities = '{
     "oauth":"test_supported",
     "provider":"test_supported",
     "schedule":"test_supported",
     "patient_exact":"test_supported",
     "patient_search":"test_supported",
     "note_writeback":"test_supported",
     "record_ux":"unsupported"
   }'::jsonb
 WHERE mode = 'test';

ALTER TABLE public.oscar_note_syncs
  DROP CONSTRAINT IF EXISTS oscar_note_syncs_status_check;

ALTER TABLE public.oscar_note_syncs
  ADD CONSTRAINT oscar_note_syncs_status_check
  CHECK (status IN ('NOT_SENT', 'SENDING', 'SENT', 'FAILED', 'UNKNOWN'));

COMMENT ON COLUMN public.oscar_integrations.time_zone IS
  'IANA time zone configured for the OSCAR installation; never inferred from the API host.';
COMMENT ON COLUMN public.oscar_integrations.capabilities IS
  'Non-secret capability verification state. Unsupported or unverified features must not appear available.';
COMMENT ON COLUMN public.oscar_integrations.last_connection_test_status IS
  'Result of the latest non-destructive provider identity connection test.';
COMMENT ON COLUMN public.oscar_note_syncs.status IS
  'UNKNOWN is reserved for an ambiguous live response where blind resubmission could duplicate a clinical note.';
