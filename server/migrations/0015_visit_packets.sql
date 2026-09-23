-- A visit packet: what a clinician chose to take out of the system, in one
-- file, with a record of what was left out and why.
--
-- The note screen could export one PDF of one note, in the browser. A visit
-- is more than that — a signed note, the corrections written after it, the
-- instructions the patient was given (and reviewed), the documents attached
-- to the chart — and a clinician asked for "the visit" was assembling it by
-- hand from four screens with no record of what they had gathered.
--
-- A packet is a row here from the moment it is asked for. The row carries the
-- SELECTION (what the clinician ticked) and the MANIFEST (what was actually
-- included, what was excluded and the reason for each exclusion, whether the
-- note was a draft) so that a packet handed to somebody can be reconciled
-- against what the system said it contained. Small packets — no attachments,
-- a modest PDF — are built in the request and returned directly; larger ones
-- are built by a job, stored under the physician's own key prefix, and
-- fetched through a short-lived presigned URL that expires with the packet.
--
-- WHAT IS NEVER IN HERE. The packet's bytes. A stored packet is an object;
-- an inline one was streamed to the caller and not kept. The row is the
-- record of the release, not a second copy of the record.
--
-- Every download is written to audit_logs (action='export') by the route
-- that mints the URL or streams the bytes, the same convention patient
-- record export uses -- this is the physician taking their own chart data
-- out, not a disclosure to a third party, so it does not use
-- log_phi_disclosure (reserved for AI-gateway transfers). download_count
-- here is the convenience counter, not the audit.

CREATE TABLE IF NOT EXISTS public.visit_packets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  note_id uuid NOT NULL REFERENCES public.patient_notes(id) ON DELETE CASCADE,
  patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  -- {"note": bool, "addenda": bool, "instructionIds": [...], "attachmentIds": [...]}
  selection jsonb NOT NULL,
  -- Written when the build finishes: included items, exclusions with reasons,
  -- draft flag, page count, byte sizes. Free of clinical text.
  manifest jsonb,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'building', 'ready', 'failed', 'expired')),
  -- inline: returned in the request that built it. stored: an object at
  -- object_key until expires_at.
  delivery text NOT NULL CHECK (delivery IN ('inline', 'stored')),
  attempts integer NOT NULL DEFAULT 0,
  failure text,
  object_key text,
  bytes bigint,
  content_type text,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  ready_at timestamptz,
  download_count integer NOT NULL DEFAULT 0,
  last_downloaded_at timestamptz
);

COMMENT ON TABLE public.visit_packets IS
  'A clinician''s request to export a visit as one file: the selection, the manifest of what was included and excluded, and where the result is (an object until expires_at, or nowhere for an inline packet). The bytes are never stored here.';
COMMENT ON COLUMN public.visit_packets.manifest IS
  'What the packet contains and what was excluded with the reason for each; no clinical text. Written by the build, never edited.';
COMMENT ON COLUMN public.visit_packets.expires_at IS
  'After this a stored packet''s object is deleted by the purge job and no download URL is minted. Inline packets have none: they were not kept.';

CREATE INDEX IF NOT EXISTS visit_packets_note_idx ON public.visit_packets (note_id);
CREATE INDEX IF NOT EXISTS visit_packets_expiry_idx ON public.visit_packets (expires_at)
  WHERE status = 'ready' AND delivery = 'stored';

ALTER TABLE public.visit_packets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Physicians see their own packets" ON public.visit_packets;
CREATE POLICY "Physicians see their own packets"
  ON public.visit_packets FOR SELECT TO authenticated USING (physician_id = auth.uid());
DROP POLICY IF EXISTS "Physicians request their own packets" ON public.visit_packets;
CREATE POLICY "Physicians request their own packets"
  ON public.visit_packets FOR INSERT TO authenticated WITH CHECK (physician_id = auth.uid());
DROP POLICY IF EXISTS "Physicians update their own packets" ON public.visit_packets;
CREATE POLICY "Physicians update their own packets"
  ON public.visit_packets FOR UPDATE TO authenticated
  USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());
DROP POLICY IF EXISTS "Physicians discard their own packets" ON public.visit_packets;
CREATE POLICY "Physicians discard their own packets"
  ON public.visit_packets FOR DELETE TO authenticated USING (physician_id = auth.uid());

-- Both roles, as 0011/0013/0014 explain; no TRUNCATE.
REVOKE ALL ON public.visit_packets FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.visit_packets TO authenticated, service_role;

DROP TRIGGER IF EXISTS update_visit_packets_updated_at ON public.visit_packets;
CREATE TRIGGER update_visit_packets_updated_at
  BEFORE UPDATE ON public.visit_packets
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
