import type { Express } from 'express';
import { createRequire } from 'node:module';
import { z } from 'zod';
import { adminPool } from '../db.js';
import { limiter } from '../middleware.js';
import { channels } from '../billing/partners.js';
import { dialSettings, patientNumber } from './clinic-dial-provider.js';
import { confirmFrontDesk, frontDeskTransaction } from './access.js';

const requireCarrier = createRequire(import.meta.url);
const route = '/telephony/reception';
const reasons = ['book', 'change', 'cancel', 'callback'] as const;
const intents = [
  /\b(book|booking|new appointment|schedule)\b/,
  /\b(change|reschedule|move)\b/,
  /\b(cancel|cancellation)\b/,
  /\b(call back|callback|return my call)\b/,
  /\b(hours|opening|open|close|address|location|directions)\b/,
];
export function receptionIntent(digit?: string, speech?: string) {
  if (digit && /^[1-5]$/.test(digit)) return Number(digit);
  const words = (speech ?? '').toLowerCase().slice(0, 300);
  if (/\b(no|not|don|urgent|emergency|pain|symptoms|medication)\b/.test(words)) return 0;
  const hits = intents.map((e, i) => (e.test(words) ? i + 1 : 0)).filter(Boolean);
  return hits.length === 1 ? hits[0]! : 0;
}

export function receptionRoutes(app: Express) {
  app.post(route, limiter(120, 60000), async (req, res) => {
    const s = dialSettings();
    const form = z.record(z.string(), z.string()).safeParse(req.body);
    if (
      process.env.CLINIC_RECEPTION_ENABLED !== 'true' ||
      !s ||
      !req.is('application/x-www-form-urlencoded') ||
      !form.success
    )
      return res.sendStatus(403);
    const twilio = requireCarrier('twilio') as typeof import('twilio');
    const data = form.data;
    if (
      data.AccountSid !== s.account ||
      data.To !== s.from ||
      !/^CA[\da-f]{32}$/i.test(data.CallSid ?? '') ||
      !twilio.validateRequest(s.token, req.get('x-twilio-signature') ?? '', s.origin + route, data)
    )
      return res.sendStatus(403);
    const xml = new twilio.twiml.VoiceResponse();
    const speech = process.env.CLINIC_RECEPTION_SPEECH === 'true';
    const intent = receptionIntent(data.Digits, speech ? data.SpeechResult : undefined);
    const caller = patientNumber(data.From ?? null);
    if (!data.Digits && !data.SpeechResult) {
      const options = speech ? 'You can also say book, change, cancel, callback or hours.' : '';
      xml.say(
        'This is an automated service for routine requests. For emergencies call 911. Do not share medical details.',
      );
      xml
        .gather({
          input: speech ? ['speech', 'dtmf'] : ['dtmf'],
          numDigits: 1,
          timeout: 6,
          method: 'POST',
          action: s.origin + route,
        })
        .say(
          'To request a call at your current number, press 1 for a booking, 2 to change an appointment, 3 to cancel or 4 for a callback. For office hours and location press 5. For staff press 0. ' +
            options,
        );
      xml.dial({ timeout: 20, record: 'do-not-record' }).number(s.desk);
    } else if (intent === 5 && process.env.CLINIC_RECEPTION_INFORMATION) {
      xml.say(process.env.CLINIC_RECEPTION_INFORMATION.slice(0, 1200));
    } else if (caller && reasons[intent - 1]) {
      await adminPool.query(
        `INSERT INTO private.desk_requests(practice_id,call_id,phone,reason) VALUES($1,$2,$3,$4) ON CONFLICT(call_id) DO NOTHING`,
        [s.practice, data.CallSid, caller, reasons[intent - 1]],
      );
      xml.say('A callback has been requested. A staff member will confirm any appointment changes.');
    } else xml.dial({ timeout: 20, record: 'do-not-record' }).number(s.desk);
    xml.hangup();
    return res.type('text/xml').send(xml.toString());
  });

  // Mounted after /front-desk authentication and before the common refusal handler.
  app.post('/front-desk/reception', limiter(90, 60000), async (req, res) => {
    const parsed = z
      .object({ practiceId: z.uuid(), clinicianId: z.uuid(), handled: z.uuid().optional() })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) return res.sendStatus(400);
    const { practiceId, clinicianId, handled } = parsed.data;
    const staff = req.actor.userId;
    const data = await frontDeskTransaction(staff, async (tx) => {
      await confirmFrontDesk(tx, staff, practiceId, clinicianId);
      if (handled)
        await tx.query(
          'UPDATE private.desk_requests SET handled_at=now(),handled_by=$1 WHERE id=$2 AND practice_id=$3 AND handled_at IS NULL',
          [staff, handled, practiceId],
        );
      const calls = (
        await tx.query(
          'SELECT id,phone,reason,created_at FROM private.desk_requests WHERE practice_id=$1 AND handled_at IS NULL ORDER BY created_at LIMIT 51',
          [practiceId],
        )
      ).rows;
      const allowed = (await channels()).some((p) =>
        p.clinics.some((c) => c.practiceId === practiceId && c.billingStaff.includes(staff)),
      );
      const accounts = allowed
        ? (
            await tx.query(
              `SELECT a.id,a.kind,a.reference,a.stage,a.updated_at, a.packet->>'day' AS day,concat_ws(' ',p.first_name,p.last_name) AS patient
   FROM private.visit_accounts a JOIN public.patients p ON p.id=a.patient_id AND p.physician_id=a.physician_id AND p.archived_at IS NULL
   JOIN public.practices c ON c.id=a.practice_id AND c.country='CA' AND lower(c.subdivision) IN ('on','ontario','ca-on')
   WHERE a.practice_id=$1 AND a.physician_id=$2 AND a.stage NOT IN ('paid','eligible','excluded')
    AND NOT EXISTS(SELECT 1 FROM private.visit_accounts newer WHERE newer.note_id=a.note_id AND newer.created_at>a.created_at)
    AND NOT EXISTS(SELECT 1 FROM public.consent_directives d WHERE d.patient_id=a.patient_id AND d.physician_id=a.physician_id AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))
   ORDER BY a.updated_at LIMIT 51`,
              [practiceId, clinicianId],
            )
          ).rows
        : [];
      await tx.query(
        `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,new_values)
   VALUES($1,$2,$3,'desk_requests',$4,$5::jsonb)`,
        [
          clinicianId,
          staff,
          handled ? 'update' : 'view',
          handled ?? null,
          JSON.stringify({ billing: allowed }),
        ],
      );
      return {
        calls: calls.slice(0, 50),
        accounts: accounts.slice(0, 50),
        more: calls.length > 50 || accounts.length > 50,
      };
    });
    return res.json(data);
  });
}
