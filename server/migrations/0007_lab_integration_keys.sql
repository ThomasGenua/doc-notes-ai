-- Per-physician lab integration keys.
--
-- Before this, POST /interop/hl7/oru authenticated a lab feed against one
-- deployment-wide LAB_INTERFACE_KEY, then took WHICH physician the message
-- was filed under from a caller-supplied X-Physician-Id header, checked only
-- for UUID shape. Anyone who knew the one shared key could file (or forge)
-- lab results into any physician's chart simply by naming a different
-- physician_id — the shared secret proved a caller belonged to some
-- integration, never which one, or whose chart it was for.
--
-- This follows the same shape refresh_tokens already uses: the caller
-- presents an opaque secret, the server hashes it and looks up the matching
-- row, and the identity is whichever physician_id that row names — never a
-- field the caller asserts.

CREATE TABLE IF NOT EXISTS public.lab_integration_keys (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  key_hash     TEXT NOT NULL UNIQUE,
  label        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at   TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_lab_integration_keys_physician
  ON public.lab_integration_keys(physician_id);

-- Reached with no actor set (the caller's identity is exactly what this table
-- resolves), same as refresh_tokens: RLS on, no policy, BYPASSRLS-only.
ALTER TABLE public.lab_integration_keys ENABLE ROW LEVEL SECURITY;
