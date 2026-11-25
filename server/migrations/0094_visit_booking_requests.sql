-- The note reference is clinician-only. The front desk receives a projection
-- of the booking window and patient identity, never note IDs or clinical text.
CREATE TABLE private.visit_booking_requests (
  id uuid PRIMARY KEY,
  physician_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  practice_id uuid NOT NULL REFERENCES public.practices(id) ON DELETE CASCADE,
  note_id uuid NOT NULL REFERENCES public.patient_notes(id) ON DELETE CASCADE,
  from_day date NOT NULL, through_day date NOT NULL CHECK (through_day >= from_day),
  withdrawn_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_active_checkout_per_note ON private.visit_booking_requests(physician_id,note_id) WHERE withdrawn_at IS NULL;
CREATE INDEX visit_booking_desk_queue ON private.visit_booking_requests(practice_id,physician_id,through_day,id) WHERE withdrawn_at IS NULL;

-- Keep past attempts so retrying a cancelled booking cannot silently book again.
CREATE TABLE private.visit_booking_links (
  request_id uuid NOT NULL REFERENCES private.visit_booking_requests(id) ON DELETE CASCADE,
  revision int NOT NULL CHECK (revision > 0),
  appointment_id uuid UNIQUE REFERENCES public.appointments(id) ON DELETE SET NULL,
  mutation_id uuid NOT NULL UNIQUE, fingerprint text NOT NULL,
  PRIMARY KEY(request_id,revision)
);
ALTER TABLE private.visit_booking_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.visit_booking_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.visit_booking_requests,private.visit_booking_links FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON private.visit_booking_requests TO authenticated;
GRANT UPDATE(withdrawn_at) ON private.visit_booking_requests TO authenticated;
GRANT SELECT ON private.visit_booking_links TO authenticated;
GRANT ALL ON private.visit_booking_requests,private.visit_booking_links TO service_role;
CREATE POLICY own_checkout ON private.visit_booking_requests FOR SELECT TO authenticated USING (physician_id=auth.uid());
-- Withdrawal must remain possible after the clinician revokes desk access.
CREATE POLICY withdraw_checkout ON private.visit_booking_requests FOR UPDATE TO authenticated
 USING (physician_id=auth.uid()) WITH CHECK (physician_id=auth.uid());
CREATE POLICY own_checkout_links ON private.visit_booking_links FOR SELECT TO authenticated
 USING (EXISTS (SELECT 1 FROM private.visit_booking_requests r WHERE r.id=request_id AND r.physician_id=auth.uid()));

-- Authenticated clinicians cannot read the access table directly. This narrow
-- predicate can only answer whether the *caller* shared their own schedule.
CREATE FUNCTION private.my_booking_desk(p_practice uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.workbench_provider(p_practice,auth.uid()) AND EXISTS
 (SELECT 1 FROM public.practice_front_desk_access WHERE practice_id=p_practice AND physician_id=auth.uid())
$$;
REVOKE ALL ON FUNCTION private.my_booking_desk(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.my_booking_desk(uuid) TO authenticated;
CREATE POLICY send_checkout ON private.visit_booking_requests FOR INSERT TO authenticated
 WITH CHECK(physician_id=auth.uid() AND private.my_booking_desk(practice_id) AND withdrawn_at IS NULL
  AND through_day>=public.clinic_today()
  AND EXISTS(SELECT 1 FROM public.patient_notes n JOIN public.patients p ON p.id=n.patient_id
    WHERE n.id=visit_booking_requests.note_id AND n.patient_id=visit_booking_requests.patient_id
      AND n.physician_id=auth.uid() AND p.physician_id=auth.uid() AND p.archived_at IS NULL AND n.signed_at IS NOT NULL)
  AND NOT EXISTS(SELECT 1 FROM public.consent_directives d WHERE d.physician_id=auth.uid()
    AND d.patient_id=visit_booking_requests.patient_id AND d.effective_on<=public.clinic_today()
    AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today())));
