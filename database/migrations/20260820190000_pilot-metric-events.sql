-- Measurement for the pilot, holding no PHI by construction.
--
-- The pilot's claim is that ambient scribing saves documentation time without
-- degrading the note. Nothing measured that: there was no way to answer "how
-- long does a note take", "how much AI text survives review", or "did anyone
-- use it this week" without reading charts, and reading charts to compute a
-- metric is exactly the kind of secondary use a privacy assessment has to
-- defend. This table exists so the pilot's numbers never require touching PHI
-- at all.
--
-- NO PHI, STRUCTURALLY. Every column is an enum, a number, a uuid or a
-- timestamp. There is deliberately no jsonb properties bag and no free-text
-- column, because a "notes" field on a metrics table is where a transcript
-- fragment ends up three months later. What cannot be stored cannot leak.
-- note_id and session_id are correlation keys; the uuid itself identifies
-- nobody, and following it to a chart requires passing patient_notes' own row
-- security.
--
-- The one identifier here is physician_id — the clinician using the product,
-- not a patient — because weekly clinician retention is one of the pilot's six
-- metrics and cannot be computed without knowing who was active.
--
-- APPEND-ONLY for the API role: SELECT and INSERT policies exist, UPDATE and
-- DELETE deliberately do not. A metric a clinician can edit after the fact is
-- not a measurement. Aggregation across physicians is done by the operator
-- through the admin role (server/scripts/pilot-report.ts), never through the
-- API.

CREATE TABLE IF NOT EXISTS public.pilot_metric_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- public.users, not auth.users — the decouple migration left auth.users as
    -- an empty shim, and a foreign key to it can never be satisfied (see
    -- 20260812020000_pgx-panels-fk-fix.sql for the shipped version of that
    -- mistake).
    physician_id uuid REFERENCES public.users(id) ON DELETE CASCADE NOT NULL,
    event text NOT NULL CHECK (event IN (
      'recording_started',
      'recording_failed',
      'transcription_failed',
      'note_drafted',
      'note_attached',
      'note_approved',
      'note_rejected'
    )),
    -- Correlates the events of one scribe session (start -> draft -> attach),
    -- which is what documentation-time-per-encounter is computed from. Client
    -- generated, meaningful only within this table.
    session_id uuid,
    -- The note the event is about, for approval latency and same-day closure.
    -- Deliberately NOT a foreign key: deleting a note must not delete the
    -- pilot's evidence that a note was made and approved, and no join to the
    -- chart is ever needed to compute a metric.
    note_id uuid,
    duration_ms integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
    -- Character count of the text the event concerns (the AI draft at
    -- note_drafted/note_attached). A length is not content.
    chars integer CHECK (chars IS NULL OR chars >= 0),
    -- note_approved only: the fraction of the AI draft's tokens that survive
    -- in the approved note, computed IN THE BROWSER from texts the client
    -- already holds. Only the number travels; neither text is sent anywhere
    -- for the comparison.
    retained_ratio numeric CHECK (retained_ratio IS NULL OR (retained_ratio >= 0 AND retained_ratio <= 1)),
    -- Closed set, so a failure reason can never be an error MESSAGE — driver
    -- errors name hosts, and speech errors could plausibly quote audio.
    error_code text CHECK (error_code IS NULL OR error_code IN (
      'mic_permission_denied',
      'recorder_error',
      'upload_failed',
      'transcription_failed',
      'other'
    )),
    created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.pilot_metric_events IS
  'PHI-free pilot measurements: enums, numbers, uuids and timestamps only. Append-only through the API; aggregated by the operator via pilot-report.';

GRANT SELECT, INSERT ON public.pilot_metric_events TO authenticated;
GRANT ALL ON public.pilot_metric_events TO service_role;

ALTER TABLE public.pilot_metric_events ENABLE ROW LEVEL SECURITY;

-- The SELECT policy exists for two reasons: the data route writes with
-- INSERT ... RETURNING, and PostgreSQL applies SELECT policies to returned
-- rows — a table with no SELECT policy is un-insertable through this API
-- (learned the hard way; see 20260814093000_practice-created-by.sql).
DROP POLICY IF EXISTS "Physicians can view their own metric events" ON public.pilot_metric_events;
CREATE POLICY "Physicians can view their own metric events"
    ON public.pilot_metric_events FOR SELECT
    TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can record their own metric events" ON public.pilot_metric_events;
CREATE POLICY "Physicians can record their own metric events"
    ON public.pilot_metric_events FOR INSERT
    TO authenticated WITH CHECK (auth.uid() = physician_id);

-- The report groups by week and physician; both aggregates walk this.
CREATE INDEX IF NOT EXISTS idx_pilot_metric_events_physician_created
  ON public.pilot_metric_events (physician_id, created_at);
CREATE INDEX IF NOT EXISTS idx_pilot_metric_events_session
  ON public.pilot_metric_events (session_id) WHERE session_id IS NOT NULL;

-- Deliberately NOT attached to audit_phi_change(): no row here is anyone's
-- health information, and diluting the PHI audit trail with telemetry makes
-- the trail harder to read for the thing it exists to answer.

-- ---------------------------------------------------------------------------

-- The AI's own draft is preserved on the note, verbatim, at the moment of
-- attachment. Two reasons, one clinical and one metrological:
--
--   * Accountability for AI-assisted documentation: "what did the model write
--     and what did the clinician change" is a question a regulator, a college
--     or a court can ask, and until now the original was overwritten by the
--     first edit and unanswerable.
--   * The acceptance metric needs the draft to diff against at approval time.
--     Keeping it HERE — in the chart, under the note's existing row security —
--     is what lets the metric event itself carry only a ratio.
--
-- Nullable: notes typed by hand have no AI draft, and that absence is itself
-- the signal that distinguishes scribed notes from manual ones.
ALTER TABLE public.patient_notes
  ADD COLUMN IF NOT EXISTS ai_draft text;

COMMENT ON COLUMN public.patient_notes.ai_draft IS
  'The AI-generated note exactly as attached, before any human edit. Null for hand-written notes.';
