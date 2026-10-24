-- Make each live OSCAR installation declare the REST contract it is using.
-- Existing installations remain unverified until a Superadmin selects a
-- profile after confirming the clinic's OSCAR deployment/version.

ALTER TABLE public.oscar_integrations
  ADD COLUMN IF NOT EXISTS adapter_profile text NOT NULL DEFAULT 'unverified';

DO $$ BEGIN
  ALTER TABLE public.oscar_integrations
    ADD CONSTRAINT oscar_integrations_adapter_profile_check
    CHECK (adapter_profile IN ('unverified', 'oscar_rest_v1', 'mock_test'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

UPDATE public.oscar_integrations
   SET adapter_profile = 'mock_test'
 WHERE mode = 'test'
   AND adapter_profile = 'unverified';

-- The OSCAR REST v1 quick-search contract is now implemented. Existing live
-- installations remain marked unverified until their first successful call.
UPDATE public.oscar_integrations
   SET capabilities = jsonb_set(capabilities, '{patient_search}', '"unverified"'::jsonb, true)
 WHERE mode = 'live'
   AND capabilities->>'patient_search' = 'unsupported';

COMMENT ON COLUMN public.oscar_integrations.adapter_profile IS
  'Explicit connector contract. oscar_rest_v1 uses OAuth 1.0a and /ws/services; unverified blocks clinical write-back.';
