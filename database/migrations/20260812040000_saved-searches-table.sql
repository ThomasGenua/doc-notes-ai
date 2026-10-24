-- Saved searches move out of the browser.
--
-- src/components/medical/GlobalSearch.tsx kept them in localStorage under
-- 'ehr_saved_searches', and phiStorage.ts lists the key as retained-and-exposed
-- rather than purged at sign-out, because the browser is the only copy:
--
--   { key: 'ehr_saved_searches', holds: 'saved searches, which may name
--     patients — the only copy' }
--
-- "May name patients" understates it. The global search on this app is how a
-- clinician reaches a chart, so a saved search is usually a patient's name, and
-- a clinician saves the ones they return to — which selects for their most
-- frequently seen patients. A list of those names sat in localStorage on
-- whatever workstation they used, readable from the developer console, outside
-- RLS, absent from the audit trail, and surviving sign-out.
--
-- It could not be purged at sign-out because it was the only copy and deleting
-- a clinician's saved searches every time they signed off is its own failure.
-- Giving it a home here removes that trade: once the row is in Postgres the
-- browser copy is redundant and can go.
--
-- Unlike the other stores still in RETAINED_BROWSER_STORES, this one needs no
-- patient matching to import. A saved search is a string the clinician typed;
-- it belongs to them, not to a patient, so there is no identity to resolve and
-- the import can be automatic rather than confirmed record by record.

CREATE TABLE IF NOT EXISTS public.saved_searches (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    physician_id uuid REFERENCES public.users(id) ON DELETE CASCADE NOT NULL,
    query text NOT NULL,
    -- How often it has been run, and when last. Carried over because the UI
    -- orders by them; they are not clinical facts.
    use_count integer NOT NULL DEFAULT 1 CHECK (use_count >= 0),
    last_used_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.saved_searches IS
  'A clinician''s saved global-search queries. Treated as PHI: on this app a search term is usually a patient name.';

GRANT SELECT, INSERT, UPDATE, DELETE ON public.saved_searches TO authenticated;
GRANT ALL ON public.saved_searches TO service_role;

ALTER TABLE public.saved_searches ENABLE ROW LEVEL SECURITY;

-- Physician-scoped with no practice arm, deliberately. A saved search is a
-- personal working list, not shared clinic data like a fridge: a colleague has
-- no reason to see which patients someone looks up most often, and that list is
-- exactly the sort of thing that should not travel further than it must.
DROP POLICY IF EXISTS "Physicians can view their own saved searches" ON public.saved_searches;
CREATE POLICY "Physicians can view their own saved searches"
    ON public.saved_searches FOR SELECT
    TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can insert their own saved searches" ON public.saved_searches;
CREATE POLICY "Physicians can insert their own saved searches"
    ON public.saved_searches FOR INSERT
    TO authenticated WITH CHECK (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can update their own saved searches" ON public.saved_searches;
CREATE POLICY "Physicians can update their own saved searches"
    ON public.saved_searches FOR UPDATE
    TO authenticated USING (auth.uid() = physician_id);

DROP POLICY IF EXISTS "Physicians can delete their own saved searches" ON public.saved_searches;
CREATE POLICY "Physicians can delete their own saved searches"
    ON public.saved_searches FOR DELETE
    TO authenticated USING (auth.uid() = physician_id);

-- One row per query per clinician. Saving the same search twice should bump the
-- count on the existing row, which is what the UI already does in memory, and
-- it makes the one-time import idempotent.
CREATE UNIQUE INDEX IF NOT EXISTS uq_saved_searches_physician_query
  ON public.saved_searches (physician_id, query);

CREATE INDEX IF NOT EXISTS idx_saved_searches_physician_recent
  ON public.saved_searches (physician_id, last_used_at DESC);

DROP TRIGGER IF EXISTS update_saved_searches_updated_at ON public.saved_searches;
CREATE TRIGGER update_saved_searches_updated_at
  BEFORE UPDATE ON public.saved_searches
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Audited, unlike vaccine_lots. 20260728190000 attached audit_phi_change() to
-- fourteen PHI tables by name and a table added later has to opt in explicitly.
-- A saved search naming a patient is a record of that clinician's interest in
-- that patient, which is the kind of access a college or a privacy
-- commissioner would expect to be able to reconstruct.
DROP TRIGGER IF EXISTS audit_saved_searches_changes ON public.saved_searches;
CREATE TRIGGER audit_saved_searches_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.saved_searches
  FOR EACH ROW EXECUTE FUNCTION public.audit_phi_change();
