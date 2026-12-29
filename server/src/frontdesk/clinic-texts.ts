import {recordDelivery} from '../notifications/delivery.js';
import type { Express } from 'express';
import { createRequire } from 'node:module';
import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { adminPool, withoutActor, type Executor } from '../db.js';
import { limiter } from '../middleware.js';
import { digest } from '../clinical/connected/shared.js';
import { confirmFrontDesk, frontDeskTransaction, NOT_SHARED } from './access.js';
import { dialSettings, patientNumber, type Settings } from './clinic-dial-provider.js';
import { callingHours } from './automated-reminders.js';

const requireCarrier = createRequire(import.meta.url);
const inbound = '/telephony/text-reply';
const sid = /^(SM|MM)[0-9a-f]{32}$/i;
const types = ['visit', 'opening', 'followup'] as const;
type Kind = (typeof types)[number];
const input = z
  .object({
    practiceId: z.uuid(),
    clinicianId: z.uuid(),
    source: z.uuid(),
    kind: z.enum(types),
    snapshot: z.string().regex(/^[a-f\d]{64}$/),
    consent: z.literal(true),
  })
  .strict();
export const configured = () =>
  process.env.CLINIC_TEXTS_ENABLED === 'true' && process.env.CLINIC_RECEPTION_ENABLED === 'true'
    ? dialSettings()
    : null;
export const recipient = (s: Settings, phone: string) => digest(['clinic-text', s.practice, phone]);
const choices = {
  visit: ['acknowledged', 'change', 'callback'],
  opening: ['interested', 'declined', 'callback'],
  followup: ['complete', 'callback', 'change'],
} as const;
export function script(kind: Kind, code: string) {
  const prompt = {
    visit: 'Upcoming appointment. 1 to acknowledge, 2 to request a change, 3 for a call.',
    opening: 'A time may be available. 1 if interested, 2 to decline, 3 for a call. Staff must confirm.',
    followup: 'After your visit, do you need help? 1 no, 2 please call, 3 help scheduling.',
  }[kind];
  return (
    prompt +
    ' Reply 1 ' +
    code +
    ', 2 ' +
    code +
    ' or 3 ' +
    code +
    '. No medical details. For emergencies call 911. STOP to opt out.'
  );
}
const consent = `p.archived_at IS NULL AND p.date_of_birth IS NOT NULL AND lower(p.preferred_contact_method) IN ('sms','text','phone','telephone')
 AND NOT EXISTS (SELECT FROM public.consent_directives d WHERE d.physician_id=p.physician_id AND d.patient_id=p.id AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))`;
// The source is always an owned appointment or a short-notice hold belonging to this staff member.
// Revalidate the snapshot and lock the source before reserving a send.
export async function textQueue(
  tx: Executor,
  staff: string,
  practice: string,
  clinician: string,
  source?: string,
  s = configured(),
  at = new Date(),
) {
  if (!s || practice !== s.practice) return;
  const params = [practice, clinician, source ?? null];
  const visits = await tx.query(
    `SELECT a.id,p.id AS patient,p.phone,p.first_name,p.last_name,p.date_of_birth::text AS dob,a.scheduled_at AS at,
  CASE WHEN a.status='completed' THEN 'followup' ELSE 'visit' END AS kind,
  CASE WHEN a.status='completed' THEN a.scheduled_at+interval '4 days' ELSE a.scheduled_at END AS expires
  FROM public.appointments a JOIN public.patients p ON p.id=a.patient_id AND p.physician_id=$2
  JOIN public.practices t ON t.id=$1 AND t.country='CA'
  WHERE a.physician_id=$2 AND ($3::uuid IS NULL OR a.id=$3) AND ${consent}
   AND ((a.status IN ('scheduled','confirmed') AND a.scheduled_at BETWEEN now()+interval '1 hour' AND now()+interval '48 hours')
      OR (a.status='completed' AND a.scheduled_at BETWEEN now()-interval '3 days' AND now()))
   ORDER BY (a.status='completed'),abs(extract(epoch from a.scheduled_at-now())),a.id LIMIT 51 ${source ? 'FOR UPDATE OF a FOR SHARE OF p' : ''}`,
    params,
  );
  const holds = await tx.query(
    `SELECT o.id,p.id AS patient,p.phone,p.first_name,p.last_name,p.date_of_birth::text AS dob,o.starts_at AS at,'opening' AS kind,o.expires_at AS expires
 FROM private.short_notice_offers o JOIN private.short_notice_entries e ON e.id=o.entry_id AND e.clinician_id=$2 AND e.practice_id=$1 AND e.ended_at IS NULL
 JOIN public.appointment_waitlist w ON w.id=e.waitlist_id AND w.patient_id=e.patient_id AND w.physician_id=$2 AND w.status='waiting'
 JOIN public.patients p ON p.id=e.patient_id AND p.physician_id=$2
 JOIN public.practices t ON t.id=$1 AND t.country='CA'
 JOIN public.appointments a ON a.id=o.slot_id AND a.physician_id=$2 AND a.scheduled_at=o.starts_at AND a.status='cancelled' AND a.appointment_type=e.visit_type
 WHERE o.clinician_id=$2 AND o.staff_id=$4 AND o.outcome='calling' AND o.expires_at>now() AND o.starts_at>now() AND ($3::uuid IS NULL OR o.id=$3)
 AND ${consent}
 AND a.patient_id IS DISTINCT FROM e.patient_id AND a.duration_minutes=e.minutes
 AND o.ends_at=o.starts_at+make_interval(mins=>a.duration_minutes)
 AND (o.starts_at AT TIME ZONE $5)::date BETWEEN e.first_day AND e.last_day
 AND (e.day_part='any' OR e.day_part=CASE WHEN extract(hour FROM o.starts_at AT TIME ZONE $5)<12 THEN 'morning' ELSE 'afternoon' END)
 AND NOT EXISTS(SELECT FROM public.appointments b WHERE b.physician_id=$2 AND b.status NOT IN ('cancelled','no-show') AND b.scheduled_at<o.ends_at AND b.scheduled_at+make_interval(mins=>b.duration_minutes)>o.starts_at)
 ORDER BY o.expires_at LIMIT 20 ${source ? 'FOR UPDATE OF o FOR SHARE OF e,w,p,a' : ''}`,
    [...params, staff, config.CLINIC_TIME_ZONE],
  );
  const items = [...holds.rows, ...visits.rows.slice(0, 50)].flatMap((r) => {
    const phone = patientNumber(r.phone);
    if (!phone || phone === s.from || phone === s.desk) return [];
    const snapshot = digest([
      practice,
      clinician,
      r.kind,
      r.id,
      r.patient,
      r.first_name,
      r.last_name,
      r.dob,
      r.at.toISOString(),
      phone,
      s.from,
      s.account,
    ]);
    return [
      {
        id: r.id as string,
        phone,
        name: r.first_name + ' ' + r.last_name,
        dob: r.dob,
        kind: r.kind as Kind,
        preview: script(r.kind, '######'),
        at: r.at,
        expires: r.expires,
        snapshot,
        patient: source ? r.patient : undefined,
      },
    ];
  });
  const suppressed = new Set(
    (
      await tx.query(
        'SELECT recipient_hash FROM private.clinic_text_stops WHERE practice_id=$1 AND recipient_hash=ANY($2::text[])',
        [practice, items.map((i) => recipient(s, i.phone))],
      )
    ).rows.map((r) => r.recipient_hash),
  );
  const sent = (
    await tx.query(
      'SELECT source_id,kind,snapshot,state FROM private.clinic_texts WHERE practice_id=$1 AND physician_id=$2 AND source_id=ANY($3::uuid[])',
      [practice, clinician, items.map((i) => i.id)],
    )
  ).rows;
  return {
    open: callingHours(at, config.CLINIC_TIME_ZONE),
    more: visits.rows.length > 50,
    items: items
      .filter((i) => !suppressed.has(recipient(s, i.phone)))
      .map((i) => {
        const old = sent.find((t) => t.source_id === i.id && t.kind === i.kind);
        return { ...i, state: old ? (old.snapshot === i.snapshot ? old.state : 'changed') : null };
      }),
  };
}
async function transmit(s: Settings, phone: string, message: string) {
  const res = await fetch('https://api.twilio.com/2010-04-01/Accounts/' + s.account + '/Messages.json', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Basic ' + Buffer.from(s.account + ':' + s.token).toString('base64') },
    body: new URLSearchParams({ From: s.from, To: phone, Body: message, StatusCallback:s.origin+statusPath }),
  });
  if (!res.ok) throw new Error('Unconfirmed');
  return z
    .object({
      sid: z.string().regex(sid),
      status: z.enum(['accepted', 'queued', 'sending', 'sent', 'delivered']),
    })
    .parse(await res.json()).sid;
}
export async function sendClinicText(
  staff: string,
  raw: unknown,
  s = configured(),
  send = transmit,
  now = new Date(),
  automatic=false,
) {
  const parsed = input.safeParse(raw);
  if (!parsed.success || !s || parsed.data.practiceId !== s.practice) throw NOT_SHARED;
  const { practiceId, clinicianId, kind, source, snapshot } = parsed.data;
  const held = await frontDeskTransaction(staff, async (tx) => {
    await confirmFrontDesk(tx, staff, practiceId, clinicianId);
    // Serialize against cancellation holds, withdrawals and replacement bookings.
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1::uuid::text,0))', [clinicianId]);
    const queue = await textQueue(tx, staff, practiceId, clinicianId, source, s, now);
    const r = queue?.items.find((i) => i.kind === kind && i.id === source);
    if (!queue?.open || !r || r.state || r.snapshot !== snapshot) throw NOT_SHARED;
    const code = String(randomInt(100000, 1000000));
    const key = recipient(s, r.phone);
    if (
      automatic &&
      !(
        await tx.query(
          `SELECT FROM private.opening_runs c JOIN private.short_notice_offers o ON o.id=c.offer_id
    JOIN private.short_notice_entries e ON e.id=o.entry_id JOIN public.users u ON u.id=c.staff_id AND u.is_active
    WHERE c.staff_id=$1 AND c.state='active' AND c.offer_id=$2 AND e.sms_recipient=$3 AND c.practice_id=$4 AND c.clinician_id=$5 FOR UPDATE OF c`,
          [staff, source, key, practiceId, clinicianId],
        )
      ).rowCount
    )
      throw NOT_SHARED;
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
    const held = (
      await tx.query(
        `INSERT INTO private.clinic_texts(practice_id,physician_id,actor_id,patient_id,source_id,kind,snapshot,recipient_hash,challenge,expires_at)
 SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,least($10::timestamptz,now()+interval '48 hours')
 WHERE $10::timestamptz>clock_timestamp()
 AND NOT EXISTS(SELECT FROM private.clinic_text_stops WHERE practice_id=$1 AND recipient_hash=$8)
 AND NOT EXISTS(SELECT FROM private.clinic_texts WHERE practice_id=$1 AND recipient_hash=$8 AND consent_verified_at>now()-interval '10 minutes')
 ON CONFLICT DO NOTHING RETURNING id`,
        [practiceId, clinicianId, staff, r.patient, source, kind, snapshot, key, code, r.expires],
      )
    ).rows[0];
    if (!held) throw NOT_SHARED;
    await tx.query(
      "INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id) VALUES($1,$2,'create','clinic_texts',$3,$4)",
      [clinicianId, staff, held.id, r.patient],
    );
    return { id: held.id, phone: r.phone, message: script(kind, code) };
  });
  let ref: string;
  try {
    ref = await send(s, held.phone, held.message);
  } catch {
    await adminPool.query(
      "UPDATE private.clinic_texts SET state='unknown' WHERE id=$1 AND state='reserved'",
      [held.id],
    );
    return { state: 'unknown' };
  }
  await adminPool.query(
    "UPDATE private.clinic_texts SET state='accepted',provider_id=$2 WHERE id=$1 AND state='reserved'",
    [held.id, ref],
  );
  return { state: 'accepted' };
}
export async function textReply(s: Settings, signature: string, data: Record<string, string>) {
  const phone = patientNumber(data.From ?? null);
  if (
    !phone ||
    data.AccountSid !== s.account ||
    data.To !== s.from ||
    !sid.test(data.MessageSid ?? '') ||
    !(requireCarrier('twilio') as typeof import('twilio')).validateRequest(
      s.token,
      signature,
      s.origin + inbound,
      data,
    )
  )
    return false;
  const key = recipient(s, phone),
    body = data.Body?.trim() ?? '';
  const stop =
    /^(STOP|STOPALL|UNSUBSCRIBE|END|QUIT|REVOKE|CANCEL|OPTOUT|ARRÊT)$/i.test(body) ||
    data.OptOutType === 'STOP';
  const reply = /^([123])\s+(\d{6})$/.exec(body);
  await withoutActor(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
    if (stop) {
      await tx.query(
        'INSERT INTO private.clinic_text_stops(practice_id,recipient_hash) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [s.practice, key],
      );
      await tx.query(
        "UPDATE private.clinic_texts SET state='stopped',answered_at=now() WHERE practice_id=$1 AND recipient_hash=$2 AND state IN ('reserved','accepted','unknown')",
        [s.practice, key],
      );
      return;
    }
    // Unstructured replies are never clinical input. A recent sender gets
    // one outstanding callback, without storing the body or guessing a chart.
    if (!reply) {
      if (!body || data.OptOutType) return;
      await tx.query(
        `INSERT INTO private.desk_requests(practice_id,call_id,phone,reason)
        SELECT $1,$2,$3,'callback'
        WHERE EXISTS(SELECT FROM private.clinic_texts WHERE practice_id=$1 AND recipient_hash=$4
          AND state='accepted' AND expires_at>now())
        AND NOT EXISTS(SELECT FROM private.desk_requests WHERE practice_id=$1 AND phone=$3 AND handled_at IS NULL)
        ON CONFLICT(call_id) DO NOTHING`,
        [s.practice, data.MessageSid, phone, key],
      );
      return;
    }
    const msg = (
      await tx.query<{ id: string; kind: Kind; physician_id: string }>(
        `SELECT id,kind,physician_id FROM private.clinic_texts WHERE practice_id=$1 AND recipient_hash=$2 AND challenge=$3 AND state='accepted' AND expires_at>now() FOR UPDATE`,
        [s.practice, key, reply[2]],
      )
    ).rows[0];
    if (!msg) return;
    const answer = choices[msg.kind][Number(reply[1]) - 1]!;
    await tx.query('UPDATE private.clinic_texts SET state=$2,inbound_id=$3,answered_at=now() WHERE id=$1', [
      msg.id,
      answer,
      data.MessageSid,
    ]);
    if (['change', 'callback', 'interested'].includes(answer)) {
      await tx.query(
        `INSERT INTO private.desk_requests(practice_id,call_id,phone,reason) VALUES($1,$2,$3,$4) ON CONFLICT(call_id) DO NOTHING`,
        [
          s.practice,
          data.MessageSid,
          phone,
          answer === 'change' ? 'change' : answer === 'interested' ? 'book' : 'callback',
        ],
      );
    }
    await tx.query(
      "INSERT INTO public.audit_logs(physician_id,action,table_name,record_id,new_values) VALUES($1,'update','clinic_texts',$2,$3::jsonb)",
      [msg.physician_id, msg.id, JSON.stringify({ answer })],
    );
  });
  return true;
}
const statusPath = '/telephony/text-status';
export async function textReceipt(s: Settings, signature: string, data: Record<string, string>) {
  if (
    data.AccountSid !== s.account ||
    !sid.test(data.MessageSid ?? '') ||
    !(requireCarrier('twilio') as typeof import('twilio')).validateRequest(
      s.token,
      signature,
      s.origin + statusPath,
      data,
    )
  )
    return false;
  const status = data.MessageStatus;
  if (status === 'delivered' || status === 'undelivered' || status === 'failed') {
    await recordDelivery('sms', data.MessageSid!, status === 'delivered' ? 'delivered' : 'failed');
  }
  return true;
}
export function clinicTextRoutes(app: Express) {
 app.post(statusPath, limiter(180, 60000), async (req, res) => {
   const s = dialSettings(),
     form = z.record(z.string(), z.string()).safeParse(req.body);
   return res.sendStatus(
     s &&
       req.is('application/x-www-form-urlencoded') &&
       form.success &&
       (await textReceipt(s, req.get('x-twilio-signature') ?? '', form.data))
       ? 204
       : 403,
   );
 });
  app.post('/front-desk/text', limiter(12, 60000), async (req, res) =>
    res.json(await sendClinicText(req.actor.userId, req.body)),
  );
  app.post(inbound, limiter(120, 60000), async (req, res) => {
    // Pausing outbound reception must not turn off signed opt-outs.
    const s = process.env.CLINIC_TEXTS_ENABLED === 'true' ? dialSettings() : null,
      form = z.record(z.string(), z.string()).safeParse(req.body);
    if (
      !s ||
      !req.is('application/x-www-form-urlencoded') ||
      !form.success ||
      !(await textReply(s, req.get('x-twilio-signature') ?? '', form.data))
    )
      return res.sendStatus(403);
    return res.type('text/xml').send('<Response/>');
  });
}
