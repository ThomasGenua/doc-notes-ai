-- Publisher grants and accreditor verification keys are provisioned by an operator.
CREATE TABLE private.publisher_grants (
  id uuid PRIMARY KEY, practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  publisher text NOT NULL, reference text NOT NULL, starts_on date NOT NULL, ends_on date NOT NULL,
  revoked boolean NOT NULL DEFAULT false, revision integer NOT NULL DEFAULT 1, processor_endpoint text,
  CHECK (starts_on <= ends_on), UNIQUE (practice_id, reference)
);
CREATE TABLE private.publisher_articles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), grant_id uuid NOT NULL REFERENCES private.publisher_grants ON DELETE CASCADE,
  citation text NOT NULL, title text NOT NULL, url text NOT NULL, version text NOT NULL, body text NOT NULL,
  search tsvector GENERATED ALWAYS AS (to_tsvector('simple', title || ' ' || citation || ' ' || body)) STORED,
  UNIQUE(grant_id,url)
);
CREATE INDEX publisher_article_search ON private.publisher_articles USING gin(search);
ALTER TABLE private.publisher_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.publisher_articles ENABLE ROW LEVEL SECURITY;
CREATE POLICY licensed_clinic ON private.publisher_grants FOR SELECT TO authenticated USING (
  NOT revoked AND public.clinic_today() BETWEEN starts_on AND ends_on AND EXISTS (
    SELECT 1 FROM public.practice_members m WHERE m.practice_id=publisher_grants.practice_id
    AND m.user_id=auth.uid() AND m.is_active AND m.role IN ('owner','admin','provider'))
);
CREATE POLICY licensed_articles ON private.publisher_articles FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM private.publisher_grants g WHERE g.id=grant_id)
);
GRANT SELECT ON private.publisher_grants, private.publisher_articles TO authenticated;

CREATE TABLE private.learning_issuers (
  decision_id uuid PRIMARY KEY REFERENCES private.learning_partner_reviews ON DELETE CASCADE,
  issuer text NOT NULL, public_key text NOT NULL, credit_system text NOT NULL, submission_url text, token_env text
);
ALTER TABLE private.learning_issuers ENABLE ROW LEVEL SECURITY;
CREATE POLICY learning_issuer_read ON private.learning_issuers FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM private.learning_partner_reviews r WHERE r.id=decision_id)
);
GRANT SELECT ON private.learning_issuers TO authenticated;
CREATE TABLE private.learning_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  entry_id uuid NOT NULL REFERENCES public.practice_work_configs ON DELETE CASCADE,
  decision_id uuid NOT NULL REFERENCES private.learning_issuers, packet jsonb NOT NULL,
  state text NOT NULL DEFAULT 'requested' CHECK (state IN ('requested','issued','revoked')),
  certificate text, signed_receipt text, credits numeric(8,2), revision integer NOT NULL DEFAULT 0,
  UNIQUE(physician_id,entry_id), UNIQUE(decision_id,certificate)
);
ALTER TABLE private.learning_claims ENABLE ROW LEVEL SECURITY;
CREATE POLICY clinician_claim ON private.learning_claims TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid());
GRANT SELECT ON private.learning_claims TO authenticated;
GRANT INSERT(id,physician_id,entry_id,decision_id,packet) ON private.learning_claims TO authenticated;
GRANT UPDATE(state,certificate,signed_receipt,credits,revision) ON private.learning_claims TO authenticated;

CREATE TABLE private.community_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), author_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  source_id uuid NOT NULL, version integer NOT NULL CHECK(version>0), name text NOT NULL,
  headings jsonb NOT NULL, specialty text NOT NULL, region text NOT NULL CHECK(region IN ('CA','US','GB','international')),
  content_hash text NOT NULL, state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','published','declined','withdrawn')),
  review_reference text, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(author_id,source_id,version)
);
CREATE INDEX community_browse ON private.community_templates(region,specialty,name) WHERE state='published';
ALTER TABLE private.community_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY community_read ON private.community_templates FOR SELECT TO authenticated USING(author_id=auth.uid() OR state='published');
CREATE POLICY community_submit ON private.community_templates FOR INSERT TO authenticated WITH CHECK(author_id=auth.uid() AND state='pending');
CREATE POLICY community_withdraw ON private.community_templates FOR UPDATE TO authenticated USING(author_id=auth.uid()) WITH CHECK(author_id=auth.uid() AND state='withdrawn');
GRANT SELECT,INSERT ON private.community_templates TO authenticated;
GRANT UPDATE(state) ON private.community_templates TO authenticated;

CREATE TABLE private.fhir_filings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices ON DELETE CASCADE,
  note_id uuid NOT NULL REFERENCES public.patient_notes ON DELETE CASCADE,
  source_hash text NOT NULL, payload_sha256 text NOT NULL, destination text NOT NULL, patient_ref text NOT NULL, encounter_ref text NOT NULL,
  remote_id text, verified_at timestamptz, UNIQUE (practice_id,note_id,source_hash)
);
ALTER TABLE private.fhir_filings ENABLE ROW LEVEL SECURITY;
CREATE POLICY clinician_fhir_filing ON private.fhir_filings TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid());
GRANT SELECT,INSERT ON private.fhir_filings TO authenticated;
GRANT UPDATE(remote_id,verified_at) ON private.fhir_filings TO authenticated;
