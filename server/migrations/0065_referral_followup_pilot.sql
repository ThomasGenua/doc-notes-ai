-- Internal preparation and explicit acknowledgements, never automatic delivery.
ALTER TABLE public.practice_work_configs DROP CONSTRAINT practice_work_configs_kind_check;
ALTER TABLE public.practice_work_configs ADD CONSTRAINT practice_work_configs_kind_check CHECK(kind IN ('specialty','emr','pdf','pilot'));
CREATE TABLE public.practice_work_openings (
 id uuid PRIMARY KEY, work_id uuid NOT NULL REFERENCES public.practice_work_items(id) ON DELETE CASCADE,
 physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
 actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 reporter text NOT NULL CHECK(reporter IN ('patient','caregiver','staff')),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(work_id,actor_id)
);
ALTER TABLE public.practice_work_openings ENABLE ROW LEVEL SECURITY;
CREATE POLICY scoped_opening ON public.practice_work_openings TO authenticated
 USING(physician_id=auth.uid() OR actor_id=auth.uid())
 WITH CHECK(actor_id=auth.uid() AND EXISTS(SELECT 1 FROM public.practice_work_items w WHERE w.id=work_id AND w.physician_id=practice_work_openings.physician_id AND w.patient_id=practice_work_openings.patient_id));
CREATE TABLE public.referral_packages (
 id uuid PRIMARY KEY, physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
 work_id uuid NOT NULL REFERENCES public.practice_work_items(id) ON DELETE CASCADE,
 content jsonb NOT NULL, source_hash text NOT NULL, request_hash text NOT NULL,
 letter_pdf bytea NOT NULL, bundle bytea NOT NULL, bundle_hash text NOT NULL,
 state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','approved','withdrawn')),
 version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.referral_package_events (
 id uuid PRIMARY KEY, physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
 package_id uuid NOT NULL REFERENCES public.referral_packages(id) ON DELETE CASCADE,
 operation text NOT NULL, payload jsonb NOT NULL, request_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.clinic_pilot_observations (
 id uuid PRIMARY KEY, physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 pilot_id uuid NOT NULL REFERENCES public.practice_work_configs(id) ON DELETE CASCADE,
 phase text NOT NULL CHECK(phase IN ('baseline','assisted')),
 workflow text NOT NULL CHECK(workflow IN ('referral','checkin','form','pharmacy','note')),
 observed_on date NOT NULL, minutes numeric NOT NULL CHECK(minutes>0 AND minutes<=480),
 corrections integer NOT NULL CHECK(corrections BETWEEN 0 AND 100),
 abandoned boolean NOT NULL, rework boolean NOT NULL, safety_stop boolean NOT NULL,
 request_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION public.guard_followthrough_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' AND current_setting('app.allow_destructive_purge',true)='on' THEN RETURN OLD; END IF;
 IF TG_OP='DELETE' OR current_setting('app.practice_work_write',true) IS DISTINCT FROM 'on' OR auth.uid() IS NULL THEN RAISE EXCEPTION 'use the dedicated workflow' USING ERRCODE='42501'; END IF;
 IF TG_TABLE_NAME='practice_work_openings' THEN
   IF TG_OP<>'INSERT' OR NEW.actor_id<>auth.uid() THEN RAISE EXCEPTION 'immutable opening' USING ERRCODE='42501'; END IF;
 ELSE
   IF NEW.physician_id<>auth.uid() THEN RAISE EXCEPTION 'owner required' USING ERRCODE='42501'; END IF;
   IF TG_OP='UPDATE' THEN
     IF TG_TABLE_NAME<>'referral_packages' OR (to_jsonb(NEW)-ARRAY['state','version']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['state','version'])
       OR NEW.version<>OLD.version+1 OR OLD.state='withdrawn' THEN RAISE EXCEPTION 'immutable snapshot' USING ERRCODE='42501'; END IF;
   END IF;
 END IF;
 RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['practice_work_openings','referral_packages','referral_package_events','clinic_pilot_observations'] LOOP
   EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
   EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO authenticated,service_role',t);
   EXECUTE format('CREATE TRIGGER guard_followthrough_record BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_followthrough_record()',t);
   IF t<>'practice_work_openings' THEN
     EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
     EXECUTE format('CREATE POLICY owned_followthrough ON public.%I TO authenticated USING(physician_id=auth.uid()) WITH CHECK(physician_id=auth.uid())',t);
   END IF;
 END LOOP;
END $$;
CREATE INDEX referral_packages_patient ON public.referral_packages(physician_id,patient_id,id);
CREATE INDEX clinic_pilot_period ON public.clinic_pilot_observations(physician_id,observed_on);
