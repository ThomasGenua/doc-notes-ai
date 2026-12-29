import { createHmac, timingSafeEqual } from 'node:crypto';
import express, { type Express } from 'express';
import { withoutActor, type Actor } from '../db.js';
import { limiter } from '../middleware.js';

type Outcome = 'delivered' | 'failed' | 'bounced' | 'delayed';
export function validMailEvent(
  raw: Buffer,
  id: string,
  time: string,
  signature: string,
  key: string,
  now = Date.now(),
) {
  if (
    !/^whsec_[A-Za-z0-9+/]+=*$/.test(key) ||
    !/^msg_[a-zA-Z0-9_-]{1,160}$/.test(id) ||
    !/^\d{10}$/.test(time) ||
    Math.abs(now / 1000 - Number(time)) > 300
  )
    return false;
  const secret = Buffer.from(key.slice(6), 'base64');
  if (secret.length < 16) return false;
  const expected = createHmac('sha256', secret)
    .update(id + '.' + time + '.')
    .update(raw)
    .digest();
  return signature.split(' ').some((part) => {
    if (!/^v1,[A-Za-z0-9+/]{43}=$/.test(part)) return false;
    const given = Buffer.from(part.slice(3), 'base64');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}
// Only attach receipts to known reservations. A duplicate or late 'delayed'
// cannot demote delivery, and a failure or bounce always requires review.
export async function recordDelivery(channel: 'sms' | 'email', provider: string, outcome: Outcome) {
  return withoutActor(async (tx) => {
    const found = (
      await tx.query(
        `SELECT CASE WHEN $1='sms' THEN EXISTS(SELECT FROM private.clinic_texts WHERE provider_id=$2)
 ELSE EXISTS(SELECT FROM private.visit_mail_reservations WHERE provider_id=$2) OR EXISTS(SELECT FROM public.notification_log WHERE provider_message_id=$2 AND channel='email') END AS ok`,
        [channel, provider],
      )
    ).rows[0]?.ok;
    if (!found) return false;
    await tx.query(
      `INSERT INTO private.clinic_delivery AS d(channel,provider_id,outcome) VALUES($1,$2,$3)
 ON CONFLICT(channel,provider_id) DO UPDATE SET outcome=excluded.outcome,checked_at=now()
 WHERE array_position(ARRAY['delayed','delivered','failed','bounced'],excluded.outcome)>array_position(ARRAY['delayed','delivered','failed','bounced'],d.outcome)`,
      [channel, provider, outcome],
    );
    return true;
  });
}
export function mailDeliveryRoute(app: Express) {
  app.post(
    '/notifications/resend',
    limiter(180, 60000),
    express.raw({ type: 'application/json', limit: '128kb', inflate: false }),
    async (req, res) => {
      if (
        !Buffer.isBuffer(req.body) ||
        !validMailEvent(
          req.body,
          req.get('svix-id') ?? '',
          req.get('svix-timestamp') ?? '',
          req.get('svix-signature') ?? '',
          process.env.CLINIC_RESEND_WEBHOOK_SECRET ?? '',
        )
      )
        return res.sendStatus(403);
      let event: { type?: string; data?: { email_id?: string } };
      try {
        event = JSON.parse(req.body.toString('utf8'));
      } catch {
        return res.sendStatus(400);
      }
      const outcomes = new Map<string, Outcome>([
        ['email.delivered', 'delivered'],
        ['email.bounced', 'bounced'],
        ['email.failed', 'failed'],
        ['email.delivery_delayed', 'delayed'],
        ['email.suppressed', 'failed'],
      ]);
      const status = outcomes.get(event?.type ?? ''),
        ref = event?.data?.email_id;
      if (status && typeof ref === 'string' && /^[\w-]{1,150}$/.test(ref))
        await recordDelivery('email', ref, status);
      return res.sendStatus(204);
    },
  );
}

export async function contactHistory(actor: Actor) {
  return withoutActor(async (tx) => {
    const rows = (
      await tx.query(
        `WITH attempts AS (
 SELECT patient_id,'sms' AS channel,provider_id,kind,consent_verified_at AS at,state FROM private.clinic_texts WHERE physician_id=$1
 UNION ALL SELECT patient_id,'email',provider_message_id,kind,sent_at,CASE WHEN status='sent' THEN 'accepted' ELSE 'failed' END
 FROM public.notification_log WHERE physician_id=$1 AND channel='email'
 UNION ALL SELECT patient_id,'email',provider_id,'visit-reminder',reserved_at,CASE WHEN provider_id IS NULL THEN 'unknown' ELSE 'accepted' END
 FROM private.visit_mail_reservations v WHERE physician_id=$1 AND NOT EXISTS(SELECT FROM public.notification_log n WHERE n.physician_id=$1 AND n.event_key=v.event_key)
 ) SELECT p.id AS "patientId",concat_ws(' ',p.first_name,p.last_name) AS name,a.at,a.kind,a.channel,a.state,
 coalesce(d.outcome,CASE WHEN a.state='failed' THEN 'failed' ELSE 'unverified' END) AS delivery
 FROM attempts a JOIN public.patients p ON p.id=a.patient_id AND p.physician_id=$1 AND p.archived_at IS NULL
 LEFT JOIN private.clinic_delivery d ON d.channel=a.channel AND d.provider_id=a.provider_id
 WHERE a.at>now()-interval '30 days' AND NOT EXISTS(SELECT FROM public.consent_directives c WHERE c.patient_id=p.id AND c.physician_id=$1 AND c.effective_on<=public.clinic_today() AND (c.withdrawn_on IS NULL OR c.withdrawn_on>public.clinic_today()))
 ORDER BY (coalesce(d.outcome,a.state) IN ('failed','bounced','delayed')) DESC,(d.outcome IS NULL) DESC,a.at DESC LIMIT 101`,
        [actor.userId],
      )
    ).rows;
    await tx.query(
      "INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name) VALUES($1,$1,'view','clinic_delivery')",
      [actor.userId],
    );
    return { items: rows.slice(0, 100), more: rows.length > 100 };
  });
}
