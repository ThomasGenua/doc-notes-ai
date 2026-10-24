-- Unfinished visits are not clinical notes. Keep PHI on the scoped server,
-- with a single writer and optimistic versions, never in browser storage.
CREATE TABLE public.scribe_workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  appointment_id uuid REFERENCES public.appointments(id) ON DELETE CASCADE,
  owner_session uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 1500000),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','attached','discarded')),
  note_id uuid REFERENCES public.patient_notes(id),
  mutation_id uuid NOT NULL,
  payload_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX scribe_workspace_active_scope ON public.scribe_workspaces
  (physician_id, patient_id, COALESCE(appointment_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE state = 'active';
ALTER TABLE public.scribe_workspaces ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_scribe_workspaces ON public.scribe_workspaces TO authenticated
  USING (physician_id = auth.uid())
  WITH CHECK (physician_id = auth.uid() AND EXISTS (
    SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid() AND p.archived_at IS NULL
  ));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.scribe_workspaces TO authenticated, service_role;

CREATE TABLE public.scribe_phrases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  shortcut text NOT NULL CHECK (shortcut ~ '^\.[a-z][a-z0-9_-]{0,39}$'),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (physician_id, shortcut)
);
ALTER TABLE public.scribe_phrases ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_scribe_phrases ON public.scribe_phrases TO authenticated
  USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.scribe_phrases TO authenticated, service_role;
