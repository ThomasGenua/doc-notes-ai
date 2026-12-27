-- One-based position in the original array, including any skipped entries.
ALTER TABLE public.ohip_remittance_lines
  ADD COLUMN source_position integer CHECK (source_position>0);

-- An old import has an owner, but no reliable indication of which practice
-- received it. Record the current Ontario practice on new imports only.
CREATE TABLE private.ohip_report_practices (
  remittance_id uuid PRIMARY KEY REFERENCES public.ohip_remittances ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE
);
CREATE INDEX ohip_reports_by_practice ON private.ohip_report_practices (physician_id, practice_id);
ALTER TABLE private.ohip_report_practices ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_ohip_report_practice ON private.ohip_report_practices TO authenticated
  USING (physician_id=auth.uid() AND EXISTS (
    SELECT FROM private.preferred_practice(auth.uid()) p
    WHERE p.id=practice_id AND p.member_role IN ('owner','admin','provider')
  ))
  WITH CHECK (physician_id=auth.uid() AND EXISTS (
    SELECT FROM public.ohip_remittances r
    JOIN private.preferred_practice(auth.uid()) p ON p.id=practice_id
    WHERE r.id=remittance_id AND r.physician_id=auth.uid() AND r.imported_by=auth.uid()
      AND p.member_role IN ('owner','admin','provider') AND p.country='CA'
  ));
GRANT SELECT, INSERT ON private.ohip_report_practices TO authenticated;

CREATE FUNCTION private.scope_ohip_import() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  INSERT INTO private.ohip_report_practices (remittance_id, physician_id, practice_id)
    SELECT NEW.id, NEW.physician_id, p.id
    FROM private.preferred_practice(NEW.physician_id) p JOIN public.practices c ON c.id=p.id
    WHERE NEW.physician_id=auth.uid() AND NEW.imported_by=auth.uid()
      AND p.member_role IN ('owner','admin','provider') AND c.country='CA'
      AND lower(btrim(c.subdivision)) IN ('on','ontario','ca-on');
  RETURN NEW;
END;
$$;
CREATE TRIGGER scope_ohip_import AFTER INSERT ON public.ohip_remittances
  FOR EACH ROW EXECUTE FUNCTION private.scope_ohip_import();

-- A review is a local workflow event. Neither an import nor a claim is editable here.
CREATE TABLE private.ohip_line_reviews (
  line_id uuid NOT NULL REFERENCES public.ohip_remittance_lines ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  version integer NOT NULL CHECK (version>0),
  stage text NOT NULL CHECK (stage IN ('checking','resolved','reopened')),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (line_id,version)
);
ALTER TABLE private.ohip_line_reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_ohip_line_reviews ON private.ohip_line_reviews TO authenticated
  USING (physician_id=auth.uid() AND EXISTS (
    SELECT FROM public.ohip_remittance_lines l
    JOIN private.ohip_report_practices p ON p.remittance_id=l.remittance_id
    WHERE l.id=line_id AND l.physician_id=auth.uid() AND p.physician_id=auth.uid()
      AND l.match_status IN ('unmatched','ambiguous')
  ));
GRANT SELECT, INSERT ON private.ohip_line_reviews TO authenticated;
