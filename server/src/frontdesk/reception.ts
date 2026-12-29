import { clinicTextRoutes, textQueue } from './clinic-texts.js';
import { routeDeskWork } from './desk-dispatch.js';
import { automatedReminderRoutes, upcomingCalls } from './automated-reminders.js';
import type { Express } from 'express';
import { createRequire } from 'node:module';
import { z } from 'zod';
import { adminPool } from '../db.js';
import { limiter } from '../middleware.js';
import { channels } from '../billing/partners.js';
import { dialSettings, patientNumber } from './clinic-dial-provider.js';
import { allowedClinicians, confirmFrontDesk, frontDeskTransaction } from './access.js';

const requireCarrier = createRequire(import.meta.url);
const route = '/telephony/reception';
const reasons = ['book', 'change', 'cancel', 'callback'] as const;
const intents = [
  /\b(book|booking|new appointment|schedule|make an appointment|prendre rendez vous|prendre un rendez vous)\b/,
  /\b(change|reschedule|move|modifier|deplacer|reporter)\b/,
  /\b(cancel|cancellation|annuler|annulation)\b/,
  /\b(call back|callback|return my call|rappeler|rappel)\b/,
  /\b(hours|opening|open|close|address|location|directions|adresse|heures|horaire)\b/,
];
export function receptionIntent(digit?: string, speech?: string) {
  if (digit) return !speech && /^[1-5]$/.test(digit) ? Number(digit) : 0;
  if (!speech || speech.length > 300) return 0;
  const words = speech
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Mark}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ');
  if (
    /\b(no|not|don|dont|never|cannot|can t|cant|urgent|emergency|pain|symptoms?|medications?|bleeding|breathing|911|pas|non|jamais|urgence|douleur|medicament|symptomes?)\b/.test(
      words,
    )
  )
    return 0;
  const hits = intents.map((e, i) => (e.test(words) ? i + 1 : 0)).filter(Boolean);
  return hits.length === 1 ? hits[0]! : 0;
}

// Twilio signs the entire callback URL, including the proposed intent. Only
// a subsequent keypad confirmation is allowed to create a desk request.
export function receptionStep(path: string, data: Record<string, string>, speech: boolean) {
  const proposed = /^\/telephony\/reception\?confirm=([1-4])$/.exec(path);
  if (proposed)
    return { intent: data.Digits === '1' && !data.SpeechResult ? Number(proposed[1]) : 0, confirmed: true };
  if (path !== route) return null;
  const lowConfidence =
    data.SpeechResult &&
    data.Confidence !== undefined &&
    !(Number(data.Confidence) >= 0.8 && Number(data.Confidence) <= 1);
  return {
    intent: lowConfidence ? 0 : receptionIntent(data.Digits, speech ? data.SpeechResult : undefined),
    confirmed: false,
  };
}

export function receptionRoutes(app: Express) {
  automatedReminderRoutes(app);
  clinicTextRoutes(app);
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
    const speech = process.env.CLINIC_RECEPTION_SPEECH === 'true';
    const step = receptionStep(req.originalUrl, data, speech);
    if (
      !step ||
      data.AccountSid !== s.account ||
      data.To !== s.from ||
      !/^CA[\da-f]{32}$/i.test(data.CallSid ?? '') ||
      !twilio.validateRequest(s.token, req.get('x-twilio-signature') ?? '', s.origin + req.originalUrl, data)
    )
      return res.sendStatus(403);
    const xml = new twilio.twiml.VoiceResponse();
    const { intent, confirmed } = step;
    const caller = patientNumber(data.From ?? null);
    if (!confirmed && !data.Digits && !data.SpeechResult) {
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
    } else if (caller && !confirmed && reasons[intent - 1]) {
      const label = [
        'a new appointment',
        'changing an appointment',
        'cancelling an appointment',
        'a general request',
      ][intent - 1];
      xml
        .gather({
          input: ['dtmf'],
          numDigits: 1,
          timeout: 6,
          method: 'POST',
          action: s.origin + route + '?confirm=' + intent,
        })
        .say(
          'Press 1 to request a call at this number about ' +
            label +
            '. For staff press 0. No appointment has been changed.',
        );
      xml.dial({ timeout: 20, record: 'do-not-record' }).number(s.desk);
    } else if (caller && confirmed && reasons[intent - 1]) {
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
      .object({
        practiceId: z.uuid(),
        clinicianId: z.uuid(),
        team: z.literal(true).optional(),
        handled: z.uuid().optional(),
        audit: z.object({ id: z.uuid(), version: z.int().positive() }).strict().optional(),
        acknowledge: z.object({ note: z.uuid(), version: z.int().positive() }).strict().optional(),
      })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) return res.sendStatus(400);
    const { practiceId, clinicianId, handled, acknowledge, audit } = parsed.data;
    if ([handled, acknowledge, audit].filter(Boolean).length > 1) return res.sendStatus(400);
    const staff = req.actor.userId;
    const data = await frontDeskTransaction(staff, async (tx) => {
      await confirmFrontDesk(tx, staff, practiceId, clinicianId);
      await routeDeskWork(tx, practiceId, staff);
      if (handled)
        await tx.query(
          'UPDATE private.desk_requests SET handled_at=now(),handled_by=$1 WHERE id=$2 AND practice_id=$3 AND handled_at IS NULL',
          [staff, handled, practiceId],
        );
      const calls = (
        await tx.query(
          `SELECT id,phone,reason,created_at,assigned_to=$2 AS mine,created_at<now()-interval '24 hours' AS overdue
           FROM private.desk_requests WHERE practice_id=$1 AND handled_at IS NULL ORDER BY created_at,id LIMIT 51`,
          [practiceId, staff],
        )
      ).rows;
      const allowed = (await channels()).some((p) =>
        p.clinics.some((c) => c.practiceId === practiceId && c.billingStaff.includes(staff)),
      );
      // The shared overview exposes counts only for this staff member's own
      // assignments. Opening a provider reuses the guarded single-provider route.
      let team: { id: string; count: number; unseen: number; oldest: string }[] | undefined;
      if (allowed && parsed.data.team) {
        const providers = await allowedClinicians(practiceId, tx);
        team = (
          await tx.query(
            `SELECT c.physician_id AS id,count(*)::int AS count,
          count(*) FILTER(WHERE c.acknowledged_at IS NULL)::int AS unseen,
          (min(c.opened_at) AT TIME ZONE 'America/Toronto')::date AS oldest
          FROM private.recovery_cases c
          JOIN public.practices t ON t.id=c.practice_id AND t.country='CA' AND lower(t.subdivision) IN ('on','ca-on','ontario')
          JOIN public.patient_notes n ON n.id=c.note_id AND n.physician_id=c.physician_id
          JOIN public.patients p ON p.id=n.patient_id AND p.physician_id=c.physician_id AND p.archived_at IS NULL
          JOIN public.practice_front_desk_access access ON access.practice_id=c.practice_id AND access.physician_id=c.physician_id
          JOIN public.practice_members m ON m.practice_id=c.practice_id AND m.user_id=c.physician_id AND m.is_active AND m.role IN ('owner','admin','provider')
          WHERE c.practice_id=$1 AND c.physician_id=ANY($2::uuid[]) AND c.assignee_id=$3 AND c.closed_at IS NULL
          AND NOT EXISTS(SELECT FROM public.consent_directives d WHERE d.patient_id=p.id AND d.physician_id=c.physician_id
          AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))
          GROUP BY c.physician_id ORDER BY unseen DESC, oldest,c.physician_id`,
            [practiceId, providers.map((p) => p.id), staff],
          )
        ).rows;
        for (const row of team) {
          await tx.query(
            `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,new_values)
           VALUES($1,$2,'view','recovery_cases','{"counts":true}'::jsonb)`,
            [row.id, staff],
          );
        }
      }
      if (audit) {
        if (!allowed) return null;
        const saved = await tx.query(
          `UPDATE private.audit_recovery SET acknowledged_at=now(),version=version+1
           WHERE practice_id=$1 AND physician_id=$2 AND assignee_id=$3 AND id=$4 AND version=$5
             AND closed_at IS NULL AND acknowledged_at IS NULL`,
          [practiceId, clinicianId, staff, audit.id, audit.version],
        );
        if (!saved.rowCount) return null;
      }
      const audits = allowed
        ? (
            await tx.query(
              `SELECT id,visit,line,version,due_on::text AS due,acknowledged_at AS seen
             FROM private.audit_recovery WHERE practice_id=$1 AND physician_id=$2 AND assignee_id=$3
             AND closed_at IS NULL ORDER BY acknowledged_at NULLS FIRST,due_on,id LIMIT 51`,
              [practiceId, clinicianId, staff],
            )
          ).rows
        : [];
      const followups = allowed
        ? (
            await tx.query(
              `SELECT c.note_id AS note,c.version,c.reason,c.acknowledged_at AS seen,concat_ws(' ',p.first_name,p.last_name) AS patient
        FROM private.recovery_cases c JOIN public.patient_notes n ON n.id=c.note_id AND n.physician_id=c.physician_id
        JOIN public.patients p ON p.id=n.patient_id AND p.physician_id=c.physician_id AND p.archived_at IS NULL
        JOIN public.practices t ON t.id=c.practice_id AND t.country='CA' AND lower(t.subdivision) IN ('on','ontario','ca-on')
        WHERE c.practice_id=$1 AND c.physician_id=$2 AND c.assignee_id=$3 AND c.closed_at IS NULL
        AND NOT EXISTS(SELECT FROM public.consent_directives d WHERE d.patient_id=p.id AND d.physician_id=$2 AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today()))
        ORDER BY c.acknowledged_at NULLS FIRST,c.opened_at LIMIT 51 FOR UPDATE OF c`,
              [practiceId, clinicianId, staff],
            )
          ).rows
        : [];
      if (acknowledge) {
        const target = followups.find(
          (f) => f.note === acknowledge.note && f.version === acknowledge.version && !f.seen,
        );
        if (!target) return null;
        await tx.query(
          'UPDATE private.recovery_cases SET acknowledged_at=now(),version=version+1 WHERE practice_id=$1 AND physician_id=$2 AND note_id=$3 AND assignee_id=$4',
          [practiceId, clinicianId, target.note, staff],
        );
        target.seen = true;
      }
      const exceptions = allowed
        ? (
            await tx.query(
              `WITH scheduled AS (
        SELECT a.id,a.scheduled_at,concat_ws(' ',p.first_name,p.last_name) AS patient,
          CASE WHEN p.date_of_birth IS NULL OR p.health_card_province IS DISTINCT FROM 'ON' OR nullif(p.health_card_number,'') IS NULL THEN 'incomplete'
            WHEN x.packet->'patient'->>'dob' IS DISTINCT FROM p.date_of_birth::text
             OR concat(x.packet->'patient'->>'healthNumber',x.packet->'patient'->>'versionCode') IS DISTINCT FROM upper(regexp_replace(p.health_card_number,'[ -]','','g'))
             OR x.packet->>'day' IS DISTINCT FROM (a.scheduled_at AT TIME ZONE 'America/Toronto')::date::text THEN 'unchecked'
            ELSE coalesce(x.stage,'unchecked') END AS stage
        FROM public.appointments a JOIN public.patients p ON p.id=a.patient_id AND p.physician_id=a.physician_id AND p.archived_at IS NULL
        JOIN public.practices t ON t.id=$1 AND t.country='CA' AND lower(t.subdivision) IN ('on','ontario','ca-on')
        LEFT JOIN LATERAL (SELECT packet,stage FROM private.visit_accounts v WHERE v.appointment_id=a.id AND v.patient_id=p.id AND v.physician_id=$2 AND v.practice_id=$1 AND v.kind='eligibility' ORDER BY v.created_at DESC LIMIT 1)x ON true
        WHERE a.physician_id=$2 AND a.status IN ('scheduled','confirmed') AND (a.scheduled_at AT TIME ZONE 'America/Toronto')::date=(now() AT TIME ZONE 'America/Toronto')::date+1
        AND NOT EXISTS(SELECT FROM public.consent_directives d WHERE d.patient_id=p.id AND d.physician_id=$2 AND d.effective_on<=public.clinic_today() AND (d.withdrawn_on IS NULL OR d.withdrawn_on>public.clinic_today())))
        SELECT * FROM scheduled WHERE stage<>'eligible' ORDER BY scheduled_at,id LIMIT 51`,
              [practiceId, clinicianId],
            )
          ).rows
        : [];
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
          handled || acknowledge || audit ? 'update' : 'view',
          handled ?? acknowledge?.note ?? audit?.id ?? null,
          JSON.stringify({ billing: allowed, acknowledged: !!acknowledge, auditVersion: audit?.version }),
        ],
      );
      return {
        team,
        texts: await textQueue(tx, staff, practiceId, clinicianId),
        reminders: await upcomingCalls(tx, staff, practiceId, clinicianId),
        audits: audits.slice(0, 50),
        calls: calls.slice(0, 50),
        accounts: accounts.slice(0, 50),
        followups: followups.slice(0, 50),
        exceptions: exceptions.slice(0, 50),
        more:
          audits.length > 50 ||
          exceptions.length > 50 ||
          followups.length > 50 ||
          calls.length > 50 ||
          accounts.length > 50,
      };
    });
    if (!data) return res.sendStatus(409);
    return res.json(data);
  });
}
