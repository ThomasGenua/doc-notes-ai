-- A receipt is committed with the saved draft, not after a client acknowledgement.
-- Retain it when a workspace is attached/discarded (its payload is cleared).
ALTER TABLE public.scribe_workspaces ADD CONSTRAINT scribe_workspace_owner_key UNIQUE(id, physician_id);
CREATE TABLE public.desktop_recovery_imports (
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  recording_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[a-f0-9]{64}$'),
  imported_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (physician_id, recording_id),
  FOREIGN KEY (workspace_id, physician_id) REFERENCES public.scribe_workspaces(id, physician_id) ON DELETE CASCADE
);
ALTER TABLE public.desktop_recovery_imports ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_desktop_recovery_imports ON public.desktop_recovery_imports TO authenticated
  USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());
GRANT SELECT, INSERT ON public.desktop_recovery_imports TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.desktop_recovery_imports TO service_role;
