CREATE FUNCTION private.preferred_practice(member_id uuid)
RETURNS TABLE(id uuid, country text, member_role text)
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT p.id,p.country,m.role FROM public.practice_members m JOIN public.practices p ON p.id=m.practice_id
  WHERE m.user_id=member_id AND m.is_active IS DISTINCT FROM false
  ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'provider' THEN 2 WHEN 'staff' THEN 3 ELSE 4 END,
           m.joined_at ASC NULLS LAST, p.id LIMIT 1
$$;

CREATE TABLE private.us_signed_reviews (
  note_id uuid PRIMARY KEY REFERENCES public.patient_notes(id) ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  revision integer NOT NULL DEFAULT 0,
  confirmed jsonb
);
ALTER TABLE private.us_signed_reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_signed_review ON private.us_signed_reviews TO authenticated
USING (physician_id=auth.uid() AND EXISTS (SELECT 1 FROM private.preferred_practice(auth.uid()) p
  WHERE p.id=practice_id AND p.country='US' AND p.member_role IN ('owner','admin','provider')))
WITH CHECK (physician_id=auth.uid());
GRANT SELECT, UPDATE(revision,confirmed) ON private.us_signed_reviews TO authenticated;

CREATE FUNCTION private.bind_us_signed_note() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.signed_at IS NOT NULL THEN RETURN NULL; END IF;
  INSERT INTO private.us_signed_reviews(note_id,practice_id,physician_id)
    SELECT NEW.id,p.id,NEW.physician_id FROM private.preferred_practice(NEW.physician_id) p
    WHERE p.country='US' AND p.member_role IN ('owner','admin','provider')
    ON CONFLICT (note_id) DO NOTHING;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.bind_us_signed_note() FROM PUBLIC;
CREATE TRIGGER bind_us_signed_note AFTER INSERT OR UPDATE OF status,signed_at ON public.patient_notes
FOR EACH ROW WHEN (NEW.signed_at IS NOT NULL AND NEW.signed_by=NEW.physician_id AND NEW.patient_id IS NOT NULL)
EXECUTE FUNCTION private.bind_us_signed_note();
