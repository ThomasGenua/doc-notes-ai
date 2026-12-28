import type { Express } from 'express';
import { createRequire } from 'node:module';
import { z } from 'zod';
import { adminPool, withoutActor, type Executor } from '../db.js';
import { limiter } from '../middleware.js';
import { config } from '../config.js';
import { digest } from '../clinical/connected/shared.js';
import { confirmFrontDesk, frontDeskTransaction, NOT_SHARED } from './access.js';
import { dialSettings, patientNumber, type Settings } from './clinic-dial-provider.js';

const requireCarrier = createRequire(import.meta.url);
const carrier = () => requireCarrier('twilio') as typeof import('twilio');
const answerPath = '/telephony/reminder/';
const sid = /^CA[\da-f]{32}$/i;
const body = z
  .object({
    practiceId: z.uuid(),
    clinicianId: z.uuid(),
    appointment: z.uuid(),
    hash: z.string().regex(/^[0-9a-f]{64}$/),
    consentVerified: z.literal(true),
  })
  .strict();
function enabled() {
  return process.env.CLINIC_AUTOMATED_REMINDERS === 'true' && process.env.CLINIC_RECEPTION_ENABLED === 'true'
    ? dialSettings()
    : null;
}

export function callingHours(at: Date, zone: string) {
  const hour = Number(
    new Intl.DateTimeFormat('en-CA', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }).format(at),
  );
  return hour >= 9 && hour < 18;
}

// Called only inside a verified front desk transaction. Match live patient and booking
// facts again while reserving. A changed booking, contact preference or opt-out blocks dispatch.
export async function upcomingCalls(
  tx: Executor,
  staff: string,
  practice: string,
  clinician: string,
  appointment?: string,
  s = enabled(),
  at = new Date(),
) {
  if (!s || practice !== s.practice) return;
  const { rows } = await tx.query(
    `SELECT a.id,a.scheduled_at,a.updated_at,p.id AS patient,p.first_name,p.last_name,p.phone,p.date_of_birth::text AS dob,c.state,c.contact_hash
 FROM public.appointments a JOIN public.patients p ON p.id=a.patient_id AND p.physician_id=a.physician_id AND p.archived_at IS NULL
 JOIN public.practices t ON t.id=$1 AND t.country='CA'
 LEFT JOIN private.automated_calls c ON c.appointment_id=a.id AND c.practice_id=t.id AND c.physician_id=a.physician_id
 WHERE a.physician_id=$2 AND a.status IN ('scheduled','confirmed') AND a.scheduled_at BETWEEN now()+interval '1 hour' AND now()+interval '48 hours'
 AND ($3::uuid IS NULL OR a.id=$3) AND p.date_of_birth IS NOT NULL AND lower(p.preferred_contact_method) IN ('phone','call','telephone') AND p.phone IS NOT NULL
 AND NOT EXISTS(SELECT FROM public.consent_directives d WHERE d.patient_id=p.id AND d.physician_id=$2 AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))
 ORDER BY a.scheduled_at,a.id LIMIT 51 ${appointment ? 'FOR UPDATE OF a FOR SHARE OF p,t' : ''}`,
    [practice, clinician, appointment ?? null],
  );
  const numbers = rows.map((r) => patientNumber(r.phone)).filter(Boolean);
  const stops = new Set(
    (
      await tx.query(
        'SELECT phone FROM private.automated_call_stops WHERE practice_id=$1 AND phone=ANY($2::text[])',
        [practice, numbers],
      )
    ).rows.map((r) => r.phone),
  );
  return {
    open: callingHours(at, config.CLINIC_TIME_ZONE),
    more: rows.length > 50,
    items: rows.slice(0, 50).flatMap((r) => {
      const phone = patientNumber(r.phone);
      if (!phone || phone === s.desk || phone === s.from || stops.has(phone)) return [];
      const hash = digest([
        practice,
        clinician,
        r.id,
        r.scheduled_at.toISOString(),
        r.updated_at?.toISOString(),
        r.patient,
        r.first_name,
        r.last_name,
        r.dob,
        phone,
        s.account,
        s.from,
      ]);
      return [
        {
          id: r.id,
          at: r.scheduled_at,
          patient: r.first_name + ' ' + r.last_name,
          dob: r.dob,
          phone,
          state: r.state && r.contact_hash !== hash ? 'changed' : r.state,
          hash: digest([staff, hash]),
          contact: appointment ? hash : undefined,
        },
      ];
    }),
  };
}
export function reminderScript(s: Settings, id: string) {
  const xml = new (carrier().twiml.VoiceResponse)();
  xml
    .gather({ input: ['dtmf'], timeout: 8, numDigits: 1, method: 'POST', action: s.origin + answerPath + id })
    .say(
      'This is an automated reminder about an upcoming appointment. For emergencies call 911. Press 1 to acknowledge, 2 to request a return call, or 3 to stop automated reminders. No appointment will change.',
    );
  xml.hangup();
  return xml.toString();
}
async function ring(s: Settings, id: string, phone: string) {
  const res = await fetch('https://api.twilio.com/2010-04-01/Accounts/' + s.account + '/Calls.json', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Basic ' + Buffer.from(s.account + ':' + s.token).toString('base64') },
    body: new URLSearchParams({
      From: s.from,
      To: phone,
      Twiml: reminderScript(s, id),
      Record: 'false',
      Timeout: '25',
    }),
  });
  if (!res.ok) throw new Error('Unconfirmed');
  return z.object({ sid: z.string().regex(sid) }).parse(await res.json()).sid;
}

export async function requestReminder(
  staff: string,
  raw: unknown,
  s = enabled(),
  dial = ring,
  at = new Date(),
) {
  const b = body.safeParse(raw);
  if (!b.success || !s || b.data.practiceId !== s.practice) throw NOT_SHARED;
  const { practiceId, clinicianId, appointment, hash } = b.data;
  const reserved = await frontDeskTransaction(staff, async (tx) => {
    await confirmFrontDesk(tx, staff, practiceId, clinicianId);
    const list = await upcomingCalls(tx, staff, practiceId, clinicianId, appointment, s, at);
    const row = list?.items[0];
    if (!list?.open || !row || row.hash !== hash || row.state) throw NOT_SHARED;
    const id = (
      await tx.query(
        `INSERT INTO private.automated_calls (practice_id,physician_id,actor_id,appointment_id,contact_hash)
   VALUES ($1,$2,$3,$4,$5) ON CONFLICT(appointment_id) DO NOTHING RETURNING id`,
        [practiceId, clinicianId, staff, appointment, row.contact],
      )
    ).rows[0]?.id;
    if (!id) throw NOT_SHARED;
    await tx.query(
      "INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id) VALUES($1,$2,'create','automated_calls',$3)",
      [clinicianId, staff, id],
    );
    return { id, phone: row.phone };
  });
  let reference: string;
  try {
    reference = await dial(s, reserved.id, reserved.phone);
  } catch {
    await adminPool.query(
      "UPDATE private.automated_calls SET state='unknown' WHERE id=$1 AND state='reserved'",
      [reserved.id],
    );
    return { state: 'unknown' };
  }
  await adminPool.query(
    "UPDATE private.automated_calls SET state='requested',provider_sid=$2 WHERE id=$1 AND state='reserved'",
    [reserved.id, reference],
  );
  return { state: 'requested' };
}

// Only a keypad response to the specific reserved outbound call can make a
// staff request. Never confirm or cancel a booking on the basis of a keypress.
export async function answerReminder(
  s: Settings,
  id: string,
  signature: string,
  data: Record<string, string>,
) {
  if (
    !z.uuid().safeParse(id).success ||
    data.AccountSid !== s.account ||
    data.From !== s.from ||
    !sid.test(data.CallSid ?? '') ||
    !/^[123]$/.test(data.Digits ?? '') ||
    data.SpeechResult ||
    !patientNumber(data.To ?? null) ||
    data.To !== patientNumber(data.To!) ||
    !carrier().validateRequest(s.token, signature, s.origin + answerPath + id, data)
  )
    return false;
  const state = data.Digits === '1' ? 'acknowledged' : data.Digits === '2' ? 'callback' : 'stopped';
  return withoutActor(async (tx) => {
    const r = (
      await tx.query(
        `UPDATE private.automated_calls SET state=$1,responded_at=now()
   WHERE id=$2 AND practice_id=$3 AND provider_sid=$4 AND state='requested' AND consent_verified_at>now()-interval '10 minutes'
   RETURNING physician_id`,
        [state, id, s.practice, data.CallSid],
      )
    ).rows[0];
    if (!r) return false;
    if (state === 'callback')
      await tx.query(
        "INSERT INTO private.desk_requests(practice_id,call_id,phone,reason) VALUES($1,$2,$3,'callback') ON CONFLICT(call_id) DO NOTHING",
        [s.practice, data.CallSid, data.To],
      );
    if (state === 'stopped')
      await tx.query(
        'INSERT INTO private.automated_call_stops(practice_id,phone) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [s.practice, data.To],
      );
    await tx.query(
      "INSERT INTO public.audit_logs(physician_id,action,table_name,record_id,new_values) VALUES($1,'update','automated_calls',$2,$3::jsonb)",
      [r.physician_id, id, JSON.stringify({ state })],
    );
    return true;
  });
}
export function automatedReminderRoutes(app: Express) {
  app.post('/front-desk/reminder', limiter(12, 60000), async (req, res) =>
    res.json(await requestReminder(req.actor.userId, req.body)),
  );
  app.post(answerPath + ':id', limiter(120, 60000), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const s = enabled(),
      form = z.record(z.string(), z.string()).safeParse(req.body);
    if (
      !s ||
      !req.is('application/x-www-form-urlencoded') ||
      !form.success ||
      !(await answerReminder(s, String(req.params.id), req.get('x-twilio-signature') ?? '', form.data))
    )
      return res.sendStatus(403);
    return res
      .type('text/xml')
      .send('<Response><Say>Response received. Thank you.</Say><Hangup/></Response>');
  });
}
