-- A physician's opt-in public listing, for the unauthenticated "find a
-- doctor near you" search introduced alongside the public symptom checker.
--
-- Everything else in this application is behind a sign-in: the patient
-- portal is scoped to a patient of a specific clinician, and the clinician
-- app is one clinician, one chart. This table exists to be the one thing a
-- stranger with no account can read, and it is designed to hold nothing but
-- what a physician chose to publish about themselves.
--
-- That is deliberate about what it excludes as much as what it includes.
-- There is no email column, because a physician's account email is a login
-- credential, not a public contact method; a listing carries a `contact_url`
-- the physician supplies themselves — a booking page, a clinic phone number
-- written out, whatever they want strangers to use. There is no join back to
-- `profiles`, which holds two-factor secrets and backup codes; a listing is a
-- deliberately separate, narrow, public-safe projection, not a view onto an
-- internal table.

CREATE TABLE IF NOT EXISTS public.physician_directory_listings (
  physician_id             UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  listed_publicly          BOOLEAN NOT NULL DEFAULT false,
  display_name             TEXT NOT NULL DEFAULT '',
  specialty                TEXT NOT NULL DEFAULT '',
  city                     TEXT NOT NULL DEFAULT '',
  region                   TEXT NOT NULL DEFAULT '',
  accepting_new_patients   BOOLEAN NOT NULL DEFAULT true,
  contact_url              TEXT NOT NULL DEFAULT '',
  bio                      TEXT NOT NULL DEFAULT '',
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT physician_directory_listings_lengths CHECK (
    length(display_name) <= 200 AND
    length(specialty) <= 200 AND
    length(city) <= 200 AND
    length(region) <= 200 AND
    length(contact_url) <= 500 AND
    length(bio) <= 1000
  ),
  -- The one thing the application-layer validation in directoryListing.ts
  -- must not be the only thing standing between an empty row and a public
  -- one: a row cannot be marked listed without the fields a search and a
  -- result card actually need.
  CONSTRAINT physician_directory_listings_complete_when_listed CHECK (
    NOT listed_publicly OR (
      length(trim(display_name)) > 0 AND
      length(trim(specialty)) > 0 AND
      length(trim(city)) > 0 AND
      length(trim(region)) > 0
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_physician_directory_listed
  ON public.physician_directory_listings (region, city)
  WHERE listed_publicly;

COMMENT ON TABLE public.physician_directory_listings IS
  'A physician''s opt-in public listing for the unauthenticated find-a-doctor search. Read by the server through withoutActor() with an explicit listed_publicly filter; RLS below is the backstop, not the only gate.';

ALTER TABLE public.physician_directory_listings ENABLE ROW LEVEL SECURITY;

-- A physician manages only their own row. This is the path Settings uses
-- (an authenticated PUT, scoped by the caller's own actor), so the ordinary
-- house shape applies here without the complication note-to-task's version
-- needed for lab_integration_keys: auth.uid() is real for every caller of
-- this policy, because unlike interop's withoutActor() reads, nothing here
-- runs before an actor exists.
DROP POLICY IF EXISTS "Physicians manage their own directory listing"
  ON public.physician_directory_listings;
CREATE POLICY "Physicians manage their own directory listing"
  ON public.physician_directory_listings
  FOR ALL
  TO authenticated
  USING (physician_id = auth.uid())
  WITH CHECK (physician_id = auth.uid());

-- The public search itself goes through withoutActor() (server/src/public/
-- directorySearch.ts), which bypasses RLS on the admin pool and filters
-- explicitly in SQL — the same pattern auth/service.ts uses for every read
-- that happens before an actor exists. This policy is not what search relies
-- on; it exists so the invariant holds regardless of how the table is ever
-- reached, and so an anon or authenticated caller hitting this table through
-- any other path sees only what its owner chose to publish.
DROP POLICY IF EXISTS "Opted-in listings are publicly readable"
  ON public.physician_directory_listings;
CREATE POLICY "Opted-in listings are publicly readable"
  ON public.physician_directory_listings
  FOR SELECT
  TO anon, authenticated
  USING (listed_publicly = true);
