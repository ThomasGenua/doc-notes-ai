-- Recoverable letter drafts, frozen presentation, recipient directory,
-- referral linkage, and template versions.
--
-- chart_letters stays append-only. A draft is a different row. Changing a
-- draft or an address-book entry does not rewrite a saved letter.
-- New referrals must name a chart. A typed patient name is not an identity.

ALTER TABLE public.chart_letters
  ADD COLUMN document_language text NOT NULL DEFAULT 'en' CHECK (document_language IN ('en', 'fr')),
  ADD COLUMN presentation jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN source_note_id uuid,
  ADD COLUMN derived_from_id uuid,
  ADD COLUMN draft_id uuid,
  ADD COLUMN contact_id uuid,
  ADD COLUMN contact_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN attachment_manifest jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN template_id uuid,
  ADD COLUMN template_version integer,
  ADD COLUMN template_name text NOT NULL DEFAULT '',
  ADD COLUMN signature_applied boolean NOT NULL DEFAULT false,
  ADD COLUMN signature_image text;

ALTER TABLE public.chart_letters
  DROP CONSTRAINT IF EXISTS chart_letters_kind_check;
ALTER TABLE public.chart_letters
  ADD CONSTRAINT chart_letters_kind_check CHECK (kind IN ('referral_letter', 'work_note', 'completed_form'));
ALTER TABLE public.chart_letters
  ADD CONSTRAINT chart_letters_derived_from_fk FOREIGN KEY (derived_from_id) REFERENCES public.chart_letters(id) ON DELETE SET NULL;
ALTER TABLE public.chart_letters
  ADD CONSTRAINT chart_letters_signature_size CHECK (signature_image IS NULL OR length(signature_image) <= 200000);

CREATE TABLE public.physician_letterhead (
  physician_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  clinic_name text NOT NULL DEFAULT '' CHECK (length(clinic_name) <= 200),
  clinic_address text NOT NULL DEFAULT '' CHECK (length(clinic_address) <= 500),
  clinic_phone text NOT NULL DEFAULT '' CHECK (length(clinic_phone) <= 20),
  clinic_fax text NOT NULL DEFAULT '' CHECK (length(clinic_fax) <= 20),
  clinic_email text NOT NULL DEFAULT '' CHECK (length(clinic_email) <= 200),
  credentials text NOT NULL DEFAULT '' CHECK (length(credentials) <= 200),
  logo_image text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT physician_letterhead_logo_size CHECK (logo_image IS NULL OR length(logo_image) <= 200000)
);
ALTER TABLE public.physician_letterhead ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_letterhead ON public.physician_letterhead FOR ALL TO authenticated
  USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.physician_letterhead TO authenticated, service_role;

CREATE TABLE public.physician_signature_images (
  physician_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  image text NOT NULL CHECK (length(image) BETWEEN 1 AND 200000),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.physician_signature_images ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_signature_image ON public.physician_signature_images FOR ALL TO authenticated
  USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.physician_signature_images TO authenticated, service_role;
COMMENT ON TABLE public.physician_signature_images IS
  'A picture of a signature the clinician may choose to place on a document. Not a digital-signature credential.';

CREATE TABLE public.referral_contacts (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  organization text NOT NULL DEFAULT '' CHECK (length(organization) <= 200),
  specialty text NOT NULL DEFAULT '' CHECK (length(specialty) <= 120),
  address text NOT NULL DEFAULT '' CHECK (length(address) <= 500),
  phone text NOT NULL DEFAULT '' CHECK (phone = '' OR phone ~ '^[0-9]{10,11}$'),
  fax text NOT NULL DEFAULT '' CHECK (fax = '' OR fax ~ '^[0-9]{10,11}$'),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  requirements text NOT NULL DEFAULT '' CHECK (length(requirements) <= 2000),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  favorite boolean NOT NULL DEFAULT false,
  last_verified_on date,
  last_used_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  mutation_id uuid NOT NULL DEFAULT gen_random_uuid(),
  payload_hash text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX referral_contacts_owner ON public.referral_contacts (physician_id, status, favorite DESC, name);
ALTER TABLE public.referral_contacts ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_referral_contacts ON public.referral_contacts FOR ALL TO authenticated
  USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.referral_contacts TO authenticated, service_role;

CREATE TABLE public.chart_letter_drafts (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('referral_letter', 'work_note')),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'discarded')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  mutation_id uuid NOT NULL,
  payload_hash text NOT NULL,
  title text NOT NULL DEFAULT '' CHECK (length(title) <= 300),
  text text NOT NULL DEFAULT '' CHECK (length(text) <= 100000),
  file_name text NOT NULL DEFAULT '' CHECK (length(file_name) <= 200),
  document_language text NOT NULL DEFAULT 'en' CHECK (document_language IN ('en', 'fr')),
  recipient text NOT NULL DEFAULT '' CHECK (length(recipient) <= 300),
  contact_id uuid REFERENCES public.referral_contacts(id) ON DELETE SET NULL,
  contact_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  contact_updated_at timestamptz,
  template_id uuid,
  template_version integer,
  template_name text NOT NULL DEFAULT '',
  source_note_id uuid,
  source_fingerprint text NOT NULL DEFAULT '',
  chart_fingerprint text NOT NULL DEFAULT '',
  fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  attachment_ids uuid[] NOT NULL DEFAULT '{}',
  derived_from_letter_id uuid,
  saved_letter_id uuid,
  apply_signature boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chart_letter_drafts_open ON public.chart_letter_drafts (physician_id, patient_id, kind, updated_at DESC)
  WHERE state = 'active';
ALTER TABLE public.chart_letter_drafts ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_letter_drafts ON public.chart_letter_drafts FOR ALL TO authenticated
  USING (physician_id = auth.uid() AND EXISTS (
    SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid()
  ))
  WITH CHECK (physician_id = auth.uid() AND EXISTS (
    SELECT 1 FROM public.patients p WHERE p.id = patient_id AND p.physician_id = auth.uid()
  ));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.chart_letter_drafts TO authenticated, service_role;
COMMENT ON TABLE public.chart_letter_drafts IS
  'Editable letter work stored on the server. Discarding clears the text and keeps the row so a stale autosave is rejected. Not a chart copy.';

CREATE TABLE public.chart_letter_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  letter_id uuid NOT NULL REFERENCES public.chart_letters(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  document_id uuid,
  position integer NOT NULL CHECK (position >= 0),
  file_name text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 300),
  file_type text NOT NULL DEFAULT '',
  file_size bigint NOT NULL DEFAULT 0,
  UNIQUE (letter_id, position)
);
ALTER TABLE public.chart_letter_attachments ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_letter_attachments ON public.chart_letter_attachments FOR ALL TO authenticated
  USING (physician_id = auth.uid()) WITH CHECK (physician_id = auth.uid());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.chart_letter_attachments TO authenticated, service_role;

ALTER TABLE public.chart_letters
  ADD CONSTRAINT chart_letters_contact_fk FOREIGN KEY (contact_id) REFERENCES public.referral_contacts(id) ON DELETE SET NULL;
ALTER TABLE public.chart_letter_drafts
  ADD CONSTRAINT chart_letter_drafts_saved_fk FOREIGN KEY (saved_letter_id) REFERENCES public.chart_letters(id) ON DELETE SET NULL;
ALTER TABLE public.chart_letter_drafts
  ADD CONSTRAINT chart_letter_drafts_derived_fk FOREIGN KEY (derived_from_letter_id) REFERENCES public.chart_letters(id) ON DELETE SET NULL;

-- Template versions. The live row stays in letter_templates / custom_forms.
-- A draft stores the version it was started from; later edits do not reach it.
ALTER TABLE public.letter_templates
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  ADD COLUMN kind text NOT NULL DEFAULT 'correspondence' CHECK (kind IN ('correspondence', 'referral_letter', 'work_note')),
  ADD COLUMN archived_at timestamptz;

CREATE TABLE public.letter_template_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES public.letter_templates(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  name text NOT NULL,
  subject text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  kind text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, version)
);
ALTER TABLE public.letter_template_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_letter_template_versions ON public.letter_template_versions FOR SELECT TO authenticated
  USING (physician_id = auth.uid());
GRANT SELECT ON public.letter_template_versions TO authenticated, service_role;

INSERT INTO public.letter_template_versions (template_id, physician_id, version, name, subject, body, kind)
SELECT id, physician_id, 1, name, subject, body, 'correspondence' FROM public.letter_templates;

CREATE FUNCTION public.bump_letter_template_version() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE next_version integer;
BEGIN
  IF NEW.name IS NOT DISTINCT FROM OLD.name AND NEW.subject IS NOT DISTINCT FROM OLD.subject
     AND NEW.body IS NOT DISTINCT FROM OLD.body AND NEW.kind IS NOT DISTINCT FROM OLD.kind THEN
    RETURN NEW;
  END IF;
  SELECT COALESCE(MAX(version), 0) + 1 INTO next_version FROM public.letter_template_versions WHERE template_id = NEW.id;
  NEW.version := next_version;
  RETURN NEW;
END;
$$;
CREATE TRIGGER bump_letter_template_version
  BEFORE UPDATE ON public.letter_templates
  FOR EACH ROW EXECUTE FUNCTION public.bump_letter_template_version();

CREATE FUNCTION public.snapshot_letter_template() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.version IS NOT DISTINCT FROM OLD.version THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.letter_template_versions (template_id, physician_id, version, name, subject, body, kind)
  VALUES (NEW.id, NEW.physician_id, NEW.version, NEW.name, NEW.subject, NEW.body, NEW.kind);
  RETURN NULL;
END;
$$;
CREATE TRIGGER snapshot_letter_template
  AFTER INSERT OR UPDATE ON public.letter_templates
  FOR EACH ROW EXECUTE FUNCTION public.snapshot_letter_template();

ALTER TABLE public.custom_forms
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);

CREATE TABLE public.custom_form_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  form_id uuid NOT NULL REFERENCES public.custom_forms(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  form_name text NOT NULL,
  description text,
  fields jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (form_id, version)
);
ALTER TABLE public.custom_form_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_custom_form_versions ON public.custom_form_versions FOR SELECT TO authenticated
  USING (physician_id = auth.uid());
GRANT SELECT ON public.custom_form_versions TO authenticated, service_role;

INSERT INTO public.custom_form_versions (form_id, physician_id, version, form_name, description, fields)
SELECT id, physician_id, 1, form_name, description, fields FROM public.custom_forms;

CREATE FUNCTION public.bump_custom_form_version() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE next_version integer;
BEGIN
  IF NEW.fields IS NOT DISTINCT FROM OLD.fields AND NEW.form_name IS NOT DISTINCT FROM OLD.form_name
     AND NEW.description IS NOT DISTINCT FROM OLD.description THEN
    RETURN NEW;
  END IF;
  SELECT COALESCE(MAX(version), 0) + 1 INTO next_version FROM public.custom_form_versions WHERE form_id = NEW.id;
  NEW.version := next_version;
  RETURN NEW;
END;
$$;
CREATE TRIGGER bump_custom_form_version
  BEFORE UPDATE ON public.custom_forms
  FOR EACH ROW EXECUTE FUNCTION public.bump_custom_form_version();

CREATE FUNCTION public.snapshot_custom_form() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.version IS NOT DISTINCT FROM OLD.version THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.custom_form_versions (form_id, physician_id, version, form_name, description, fields)
  VALUES (NEW.id, NEW.physician_id, NEW.version, NEW.form_name, NEW.description, NEW.fields);
  RETURN NULL;
END;
$$;
CREATE TRIGGER snapshot_custom_form
  AFTER INSERT OR UPDATE ON public.custom_forms
  FOR EACH ROW EXECUTE FUNCTION public.snapshot_custom_form();

ALTER TABLE public.referrals
  ADD COLUMN chart_letter_id uuid REFERENCES public.chart_letters(id) ON DELETE SET NULL,
  ADD COLUMN contact_id uuid REFERENCES public.referral_contacts(id) ON DELETE SET NULL,
  ADD COLUMN provider_confirmed_at timestamptz,
  ADD COLUMN recipient_confirmed_at timestamptz,
  ADD COLUMN idempotency_key uuid;
CREATE UNIQUE INDEX referrals_idempotency ON public.referrals (physician_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX referrals_letter ON public.referrals (chart_letter_id) WHERE chart_letter_id IS NOT NULL;

ALTER TABLE public.fax_jobs
  ADD COLUMN referral_id uuid REFERENCES public.referrals(id) ON DELETE SET NULL;

CREATE TABLE public.referral_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referral_id uuid NOT NULL REFERENCES public.referrals(id) ON DELETE CASCADE,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid,
  kind text NOT NULL CHECK (kind IN (
    'letter_prepared', 'document_saved', 'export_generated',
    'transmission_attempted', 'provider_confirmed', 'recipient_confirmed',
    'appointment_booked', 'report_received', 'report_reviewed', 'manual_send_recorded'
  )),
  manual boolean NOT NULL DEFAULT false,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  idempotency_key text,
  UNIQUE (referral_id, idempotency_key)
);
CREATE INDEX referral_events_referral ON public.referral_events (referral_id, occurred_at);
ALTER TABLE public.referral_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_referral_events ON public.referral_events FOR SELECT TO authenticated
  USING (physician_id = auth.uid());
GRANT SELECT, INSERT ON public.referral_events TO authenticated, service_role;
COMMENT ON TABLE public.referral_events IS
  'What happened to a referral. detail holds ids and methods only, never letter text. manual is true when a person recorded the event rather than a provider responding.';

CREATE FUNCTION public.referrals_require_chart() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_first text;
  v_last text;
  v_check_document boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.patient_id IS NULL THEN
      RAISE EXCEPTION 'A referral must be linked to a chart' USING ERRCODE = '23514';
    END IF;
    SELECT first_name, last_name INTO v_first, v_last
      FROM public.patients WHERE id = NEW.patient_id AND physician_id = NEW.physician_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Referral chart does not belong to this clinician' USING ERRCODE = '42501';
    END IF;
    NEW.patient_name := v_first || ' ' || v_last;
    v_check_document := NEW.report_document_id IS NOT NULL;
  ELSE
    IF NEW.patient_id IS DISTINCT FROM OLD.patient_id
       AND NOT public.patient_merge_reparenting(OLD.patient_id, NEW.patient_id) THEN
      RAISE EXCEPTION 'A referral cannot move to another chart' USING ERRCODE = '42501';
    END IF;
    v_check_document := NEW.report_document_id IS NOT NULL AND NEW.report_document_id IS DISTINCT FROM OLD.report_document_id;
  END IF;
  IF v_check_document THEN
    IF NEW.patient_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.patient_documents d
       WHERE d.id = NEW.report_document_id AND d.patient_id = NEW.patient_id AND d.physician_id = NEW.physician_id
    ) THEN
      RAISE EXCEPTION 'That document is not on this chart' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER referrals_require_chart
  BEFORE INSERT OR UPDATE ON public.referrals
  FOR EACH ROW EXECUTE FUNCTION public.referrals_require_chart();

CREATE FUNCTION public.referrals_log_manual_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status = 'sent' AND OLD.status IS DISTINCT FROM 'sent' THEN
    INSERT INTO public.referral_events (referral_id, physician_id, patient_id, kind, manual, detail)
    VALUES (NEW.id, NEW.physician_id, NEW.patient_id, 'manual_send_recorded', true, '{"source":"status"}'::jsonb);
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.report_received_at IS NOT NULL AND OLD.report_received_at IS NULL THEN
    INSERT INTO public.referral_events (referral_id, physician_id, patient_id, kind, manual, detail)
    VALUES (NEW.id, NEW.physician_id, NEW.patient_id, 'report_received', true, '{}'::jsonb);
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.acknowledged_at IS NOT NULL AND OLD.acknowledged_at IS NULL THEN
    INSERT INTO public.referral_events (referral_id, physician_id, patient_id, kind, manual, detail)
    VALUES (NEW.id, NEW.physician_id, NEW.patient_id, 'report_reviewed', true, '{}'::jsonb);
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.scheduled_date IS NOT NULL AND OLD.scheduled_date IS NULL THEN
    INSERT INTO public.referral_events (referral_id, physician_id, patient_id, kind, manual, detail)
    VALUES (NEW.id, NEW.physician_id, NEW.patient_id, 'appointment_booked', true, '{}'::jsonb);
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.recipient_confirmed_at IS NOT NULL AND OLD.recipient_confirmed_at IS NULL THEN
    INSERT INTO public.referral_events (referral_id, physician_id, patient_id, kind, manual, detail)
    VALUES (NEW.id, NEW.physician_id, NEW.patient_id, 'recipient_confirmed', true, '{}'::jsonb);
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER referrals_log_manual_event
  AFTER UPDATE ON public.referrals
  FOR EACH ROW EXECUTE FUNCTION public.referrals_log_manual_event();

REVOKE EXECUTE ON FUNCTION public.referrals_log_manual_event() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.snapshot_letter_template() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.snapshot_custom_form() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.referrals_require_chart() FROM PUBLIC;
