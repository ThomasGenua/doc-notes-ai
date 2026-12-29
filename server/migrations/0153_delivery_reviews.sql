-- Reservation keys contain appointment details. Use a separate opaque handle
-- for reservations that have no corresponding notification log entry.
ALTER TABLE private.visit_mail_reservations
  ADD COLUMN attempt_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE;
CREATE INDEX delivery_notification_owner ON public.notification_log(physician_id,patient_id,event_key);
CREATE INDEX delivery_reservation_owner ON private.visit_mail_reservations(physician_id);
CREATE INDEX delivery_text_owner ON private.clinic_texts(physician_id);

-- Only the chart owner can document a manual outcome. No message, destination,
-- provider identifier or free text is copied into this history.
CREATE TABLE private.delivery_reviews (
  physician_id uuid NOT NULL REFERENCES public.users ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients ON DELETE CASCADE,
  attempt_id uuid NOT NULL,
  revision integer NOT NULL CHECK(revision > 0),
  delivery text NOT NULL CHECK(delivery IN ('failed','bounced')),
  decision text NOT NULL CHECK(decision IN ('retry','reached','unnecessary','reopen')),
  due_on date,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (physician_id,attempt_id,revision),
  CHECK ((decision='retry') = (due_on IS NOT NULL))
);
ALTER TABLE private.delivery_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.delivery_reviews FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON private.delivery_reviews TO authenticated;
CREATE POLICY owner_delivery_review ON private.delivery_reviews FOR SELECT TO authenticated
  USING (physician_id=auth.uid() AND EXISTS (
    SELECT FROM public.patients p WHERE p.id=delivery_reviews.patient_id AND p.physician_id=auth.uid()
      AND p.archived_at IS NULL AND NOT EXISTS (
        SELECT FROM public.consent_directives c WHERE c.patient_id=p.id AND c.physician_id=auth.uid()
          AND c.effective_on<=public.clinic_today() AND (c.withdrawn_on IS NULL OR c.withdrawn_on>public.clinic_today())
      )
  ));

-- Keep the SMS, reservation and webhook tables service-only. The owner can
-- read a projection using the same access check in the log and safety inbox.
CREATE FUNCTION private.delivery_attempts()
RETURNS TABLE (
  attempt_id uuid, patient_id uuid, channel text, kind text, attempted_at timestamptz,
  state text, delivery text, revision integer, decision text, due_on date
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH attempts AS (
  SELECT t.id,t.patient_id,'sms' AS channel,t.provider_id,t.kind,t.consent_verified_at AS at,t.state
  FROM private.clinic_texts t WHERE t.physician_id=auth.uid()
  UNION ALL
  SELECT n.id,n.patient_id,'email',n.provider_message_id,n.kind,n.sent_at,
    CASE WHEN n.status='sent' THEN 'accepted' ELSE n.status END
  FROM public.notification_log n WHERE n.physician_id=auth.uid() AND n.channel='email'
  UNION ALL
  SELECT v.attempt_id,v.patient_id,'email',v.provider_id,'visit-reminder',v.reserved_at,
    CASE WHEN v.provider_id IS NULL THEN 'unknown' ELSE 'accepted' END
  FROM private.visit_mail_reservations v WHERE v.physician_id=auth.uid() AND NOT EXISTS(
   SELECT FROM public.notification_log n WHERE n.physician_id=v.physician_id AND n.patient_id=v.patient_id
      AND n.event_key=v.event_key AND n.kind='visit-reminder')
 ), visible AS (
  SELECT a.id,a.patient_id,a.channel,a.kind,a.at,a.state,
    CASE WHEN a.state='suppressed' THEN 'suppressed'
         ELSE coalesce(d.outcome,CASE WHEN a.state='failed' THEN 'failed' ELSE 'unverified' END) END AS outcome,
    (coalesce(d.checked_at,a.at) AT TIME ZONE coalesce(nullif(current_setting('app.clinic_time_zone',true),''),'America/Toronto'))::date AS failed_on
  FROM attempts a JOIN public.patients p ON p.id=a.patient_id AND p.physician_id=auth.uid() AND p.archived_at IS NULL
  LEFT JOIN private.clinic_delivery d ON d.channel=a.channel AND d.provider_id=a.provider_id
  WHERE NOT EXISTS(SELECT FROM public.consent_directives c WHERE c.patient_id=p.id AND c.physician_id=auth.uid()
    AND c.effective_on<=public.clinic_today() AND (c.withdrawn_on IS NULL OR c.withdrawn_on>public.clinic_today()))
 )
 SELECT v.id,v.patient_id,v.channel,v.kind,v.at,v.state,v.outcome,coalesce(r.revision,0),
   CASE WHEN r.delivery=v.outcome THEN r.decision END,
   CASE WHEN v.outcome IN ('failed','bounced') THEN
    CASE WHEN r.delivery IS DISTINCT FROM v.outcome THEN v.failed_on
         WHEN r.decision='retry' THEN r.due_on
         WHEN r.decision='reopen' THEN v.failed_on END
   END
 FROM visible v
 LEFT JOIN LATERAL (
   SELECT h.delivery,h.revision,h.decision,h.due_on FROM private.delivery_reviews h
   WHERE h.physician_id=auth.uid() AND h.patient_id=v.patient_id AND h.attempt_id=v.id
   ORDER BY h.revision DESC LIMIT 1
 ) r ON v.outcome IN ('failed','bounced')
$$;
REVOKE ALL ON FUNCTION private.delivery_attempts() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.delivery_attempts() TO authenticated;

CREATE POLICY record_delivery_review ON private.delivery_reviews FOR INSERT TO authenticated
  WITH CHECK (physician_id=auth.uid() AND current_setting('app.practice_work_write',true)='on'
    AND (due_on IS NULL OR due_on BETWEEN public.clinic_today() AND public.clinic_today()+30)
    AND EXISTS (
      SELECT FROM private.delivery_attempts() a
      WHERE a.attempt_id=delivery_reviews.attempt_id AND a.patient_id=delivery_reviews.patient_id
        AND a.delivery=delivery_reviews.delivery AND a.revision+1=delivery_reviews.revision
        AND (a.due_on IS NULL)=(delivery_reviews.decision='reopen')
    ));
