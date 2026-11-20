-- Deployment-wide, patient-free editorial ledger. No clinical releases are
-- seeded. The web roles have no access to the underlying table or its writers.
CREATE TABLE private.guidance_release_events (
  revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  topic text NOT NULL CHECK (topic ~ '^[a-z0-9-]{1,80}$'),
  decision text NOT NULL CHECK(decision IN ('approve','withdraw')),
  review_ref text NOT NULL CHECK(review_ref ~ '^[A-Za-z0-9_-]{1,64}$'),
  digest text, reviewed_on date, expires_on date,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  operator_role name NOT NULL DEFAULT session_user,
  CHECK ((decision='withdraw' AND digest IS NULL AND reviewed_on IS NULL AND expires_on IS NULL)
    OR (decision='approve' AND digest IS NOT NULL AND digest ~ '^[a-f0-9]{64}$'
      AND reviewed_on IS NOT NULL AND expires_on IS NOT NULL AND expires_on>reviewed_on))
);
CREATE INDEX guidance_release_latest ON private.guidance_release_events(topic,revision DESC);
REVOKE ALL ON private.guidance_release_events FROM PUBLIC,anon,authenticated;
CREATE FUNCTION private.guidance_manifest() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  WITH latest AS (
    SELECT DISTINCT ON (topic) * FROM private.guidance_release_events ORDER BY topic,revision DESC
  )
  SELECT jsonb_build_object('schema',1,'revision',coalesce(max(revision),0)::text,
    'issuedAt',statement_timestamp(),'releases',coalesce(jsonb_agg(jsonb_build_object(
      'topicId',topic,'sha256',digest,'reviewedOn',reviewed_on,'expiresOn',expires_on,
      'reviewRecord','release-'||revision) ORDER BY topic) FILTER (WHERE decision='approve'),'[]'::jsonb))
  FROM latest
$$;
REVOKE ALL ON FUNCTION private.guidance_manifest() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.guidance_manifest() TO authenticated;
