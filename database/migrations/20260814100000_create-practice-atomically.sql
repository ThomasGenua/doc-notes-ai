-- Creating a practice and its owner membership in one transaction.
--
-- The client did this as two separate HTTP requests: insert the practice, then
-- insert the owner `practice_members` row. There is no transaction across two
-- requests, so when the second failed the first had already committed — and a
-- practice with no members cannot be administered, has no jurisdiction anyone
-- can read, and is invisible to everybody except whoever created it. That is
-- exactly what happened while the membership insert was being refused by RLS
-- (see 20260814094000): the UI reported success and left the orphan behind.
--
-- Fixing the RLS refusal stopped it happening for that reason. It did not make
-- the two writes atomic, so any other failure between them — a dropped
-- connection, a rate limit, the tab being closed — produces the same orphan.
-- A function makes the pair atomic, because a function body is one statement.
--
-- SECURITY INVOKER, deliberately. A SECURITY DEFINER function would run as the
-- owner and silently bypass the row-level policies that are the whole reason
-- this deployment runs the API as a non-BYPASSRLS role. Both inserts below are
-- subject to exactly the same checks they would face from the client:
--
--   practices          INSERT requires created_by = auth.uid(), which is set here
--   practice_members   INSERT requires user_id = auth.uid() AND role = 'owner'
--
-- The second insert has no RETURNING, so unlike the client's version it never
-- has to satisfy the SELECT policy at all.
--
-- Returns the practice row so the caller has the same shape it had from
-- `.insert().select().single()`.

CREATE OR REPLACE FUNCTION public.create_practice(
  p_name text,
  p_country text DEFAULT 'CA',
  p_subdivision text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_email text DEFAULT NULL,
  p_npi text DEFAULT NULL
)
RETURNS public.practices
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_practice public.practices;
  v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL THEN
    -- insufficient_privilege: the error handler maps this to 403 rather than
    -- letting it surface as an internal error.
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  IF coalesce(btrim(p_name), '') = '' THEN
    RAISE EXCEPTION 'a practice needs a name' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.practices (name, country, subdivision, address, phone, email, npi, created_by)
  VALUES (
    btrim(p_name),
    coalesce(p_country, 'CA'),
    nullif(btrim(coalesce(p_subdivision, '')), ''),
    nullif(btrim(coalesce(p_address, '')), ''),
    nullif(btrim(coalesce(p_phone, '')), ''),
    nullif(btrim(coalesce(p_email, '')), ''),
    nullif(btrim(coalesce(p_npi, '')), ''),
    v_actor
  )
  RETURNING * INTO v_practice;

  INSERT INTO public.practice_members (practice_id, user_id, role)
  VALUES (v_practice.id, v_actor, 'owner');

  RETURN v_practice;
END;
$$;

COMMENT ON FUNCTION public.create_practice IS
  'Creates a practice and its owner membership atomically. SECURITY INVOKER: RLS still applies to both inserts.';

REVOKE ALL ON FUNCTION public.create_practice(text, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_practice(text, text, text, text, text, text, text) TO authenticated;
