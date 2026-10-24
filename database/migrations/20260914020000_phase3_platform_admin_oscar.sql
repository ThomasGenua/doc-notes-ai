-- Phase 3: platform administration and organization-scoped OSCAR connectivity.
--
-- Clinical records remain physician-owned. Platform administrators operate on
-- account, tenant, billing and integration metadata only; the tables below do
-- not grant them a path to patient charts, transcripts or note bodies.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS platform_role text NOT NULL DEFAULT 'doctor';

DO $$ BEGIN
  ALTER TABLE public.users ADD CONSTRAINT users_platform_role_check
    CHECK (platform_role IN ('doctor', 'superadmin'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS users_platform_role_idx
  ON public.users (platform_role) WHERE platform_role = 'superadmin';

CREATE TABLE IF NOT EXISTS public.platform_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  target_type text NOT NULL,
  target_id uuid,
  practice_id uuid REFERENCES public.practices(id) ON DELETE SET NULL,
  outcome text NOT NULL CHECK (outcome IN ('success', 'failure')),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS platform_audit_events_created_idx
  ON public.platform_audit_events (created_at DESC);
CREATE INDEX IF NOT EXISTS platform_audit_events_practice_idx
  ON public.platform_audit_events (practice_id, created_at DESC)
  WHERE practice_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.oscar_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 120),
  base_url text NOT NULL CHECK (base_url ~ '^https://[^[:space:]]+$'),
  mode text NOT NULL DEFAULT 'live' CHECK (mode IN ('live', 'test')),
  status text NOT NULL DEFAULT 'ready'
    CHECK (status IN ('ready', 'connected', 'degraded', 'disconnected')),
  client_key_ciphertext text,
  client_secret_ciphertext text,
  api_version text,
  configured_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  last_success_at timestamptz,
  last_failure_at timestamptz,
  last_failure_category text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (practice_id, display_name),
  CHECK (
    (client_key_ciphertext IS NULL AND client_secret_ciphertext IS NULL)
    OR (client_key_ciphertext IS NOT NULL AND client_secret_ciphertext IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS oscar_integrations_practice_idx
  ON public.oscar_integrations (practice_id, status);

CREATE TABLE IF NOT EXISTS public.oscar_provider_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  integration_id uuid NOT NULL REFERENCES public.oscar_integrations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'connected', 'incomplete', 'revoked', 'error')),
  provider_reference text,
  provider_display_name text,
  access_token_ciphertext text,
  access_token_secret_ciphertext text,
  connected_at timestamptz,
  revoked_at timestamptz,
  last_success_at timestamptz,
  last_failure_at timestamptz,
  last_failure_category text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (integration_id, user_id),
  CHECK (
    status <> 'connected'
    OR (
      provider_reference IS NOT NULL
      AND access_token_ciphertext IS NOT NULL
      AND access_token_secret_ciphertext IS NOT NULL
    )
  )
);

CREATE INDEX IF NOT EXISTS oscar_provider_connections_user_idx
  ON public.oscar_provider_connections (user_id, status);

CREATE TABLE IF NOT EXISTS public.oscar_oauth_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  integration_id uuid NOT NULL REFERENCES public.oscar_integrations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  state_hash text NOT NULL UNIQUE,
  request_token_hash text NOT NULL UNIQUE,
  request_token_secret_ciphertext text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS oscar_oauth_transactions_expiry_idx
  ON public.oscar_oauth_transactions (expires_at)
  WHERE consumed_at IS NULL;

-- A GPTDoc consultation is the durable bridge between an OSCAR appointment /
-- demographic and the signed patient_notes row eventually produced in GPTDoc.
-- External identifiers are encrypted; hashes support safe equality checks and
-- deduplication without putting those identifiers in logs or admin screens.
CREATE TABLE IF NOT EXISTS public.oscar_consultation_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  integration_id uuid NOT NULL REFERENCES public.oscar_integrations(id) ON DELETE CASCADE,
  provider_connection_id uuid NOT NULL REFERENCES public.oscar_provider_connections(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  note_id uuid UNIQUE REFERENCES public.patient_notes(id) ON DELETE RESTRICT,
  demographic_reference_ciphertext text NOT NULL,
  demographic_reference_hash text NOT NULL,
  appointment_reference_ciphertext text,
  appointment_reference_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (integration_id, physician_id, appointment_reference_hash)
);

CREATE INDEX IF NOT EXISTS oscar_consultation_links_physician_idx
  ON public.oscar_consultation_links (physician_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.oscar_note_syncs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consultation_link_id uuid NOT NULL UNIQUE
    REFERENCES public.oscar_consultation_links(id) ON DELETE CASCADE,
  note_id uuid NOT NULL UNIQUE REFERENCES public.patient_notes(id) ON DELETE RESTRICT,
  integration_id uuid NOT NULL REFERENCES public.oscar_integrations(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'NOT_SENT'
    CHECK (status IN ('NOT_SENT', 'SENDING', 'SENT', 'FAILED')),
  idempotency_key text NOT NULL UNIQUE,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_attempt_at timestamptz,
  sent_at timestamptz,
  external_note_reference text,
  error_category text,
  error_detail text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS oscar_note_syncs_status_idx
  ON public.oscar_note_syncs (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.oscar_sync_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  integration_id uuid NOT NULL REFERENCES public.oscar_integrations(id) ON DELETE CASCADE,
  provider_connection_id uuid REFERENCES public.oscar_provider_connections(id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('success', 'failure')),
  error_category text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS oscar_sync_events_integration_idx
  ON public.oscar_sync_events (integration_id, created_at DESC);

-- Existing Phase 2 URL preparations are copied where a user already belongs
-- to a practice. Credentials were never stored in that table, so migrated rows
-- remain `ready` and require a Superadmin to add registered OSCAR client keys.
INSERT INTO public.oscar_integrations (
  practice_id, display_name, base_url, mode, status, configured_by
)
SELECT DISTINCT ON (s.user_id)
       pm.practice_id, 'OSCAR Pro', regexp_replace(s.base_url, '/+$', ''),
       'live', 'ready', s.user_id
  FROM public.oscar_integration_settings s
  JOIN public.practice_members pm ON pm.user_id = s.user_id AND pm.is_active
 WHERE NOT EXISTS (
   SELECT 1 FROM public.oscar_integrations i WHERE i.practice_id = pm.practice_id
 )
 ORDER BY s.user_id, CASE pm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END
ON CONFLICT (practice_id, display_name) DO NOTHING;

-- The old per-user preparation table is retained to avoid destructive data
-- loss, but it is no longer a browser-facing integration API.
DROP POLICY IF EXISTS "users manage their OSCAR preparation" ON public.oscar_integration_settings;
CREATE POLICY "legacy OSCAR preparation is server only"
  ON public.oscar_integration_settings FOR ALL TO authenticated
  USING (false) WITH CHECK (false);
REVOKE ALL ON public.oscar_integration_settings FROM authenticated;

-- All Phase 3 operational tables are reached through dedicated, authorized
-- server routes. The generic /data API must not expose them, even to a caller
-- who guesses a table name.
ALTER TABLE public.platform_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oscar_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oscar_provider_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oscar_oauth_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oscar_consultation_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oscar_note_syncs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oscar_sync_events ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'platform_audit_events',
    'oscar_integrations',
    'oscar_provider_connections',
    'oscar_oauth_transactions',
    'oscar_consultation_links',
    'oscar_note_syncs',
    'oscar_sync_events'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'server routes only', table_name);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (false) WITH CHECK (false)',
      'server routes only', table_name
    );
  END LOOP;
END $$;

REVOKE ALL ON public.platform_audit_events FROM authenticated;
REVOKE ALL ON public.oscar_integrations FROM authenticated;
REVOKE ALL ON public.oscar_provider_connections FROM authenticated;
REVOKE ALL ON public.oscar_oauth_transactions FROM authenticated;
REVOKE ALL ON public.oscar_consultation_links FROM authenticated;
REVOKE ALL ON public.oscar_note_syncs FROM authenticated;
REVOKE ALL ON public.oscar_sync_events FROM authenticated;

GRANT ALL ON public.platform_audit_events TO service_role;
GRANT ALL ON public.oscar_integrations TO service_role;
GRANT ALL ON public.oscar_provider_connections TO service_role;
GRANT ALL ON public.oscar_oauth_transactions TO service_role;
GRANT ALL ON public.oscar_consultation_links TO service_role;
GRANT ALL ON public.oscar_note_syncs TO service_role;
GRANT ALL ON public.oscar_sync_events TO service_role;

COMMENT ON COLUMN public.users.platform_role IS
  'Platform-level role. Separate from clinical practice roles in user_roles and practice_members.';
COMMENT ON TABLE public.platform_audit_events IS
  'Non-clinical platform and integration audit trail. Detail must not contain PHI or secrets.';
COMMENT ON TABLE public.oscar_integrations IS
  'Organization-level OSCAR deployment configuration. Secret fields are AES-256-GCM ciphertext.';
COMMENT ON TABLE public.oscar_provider_connections IS
  'Provider-level OAuth authorization for an organization OSCAR integration.';
COMMENT ON TABLE public.oscar_consultation_links IS
  'Minimal encrypted association from a GPTDoc consultation/note to OSCAR references.';
COMMENT ON TABLE public.oscar_note_syncs IS
  'Idempotent outbound note synchronization state; no note content or OSCAR payload is stored.';
