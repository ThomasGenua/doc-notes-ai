import type { Pool } from 'pg';
import { adminPool } from '../db.js';
import { config } from '../config.js';
import { sendClinicalMail, type Mail, type SendResult } from '../email/mailer.js';
import { renderNudge, type NudgeKind } from './messages.js';
import { issueUnsubscribeToken, unsubscribeUrl } from './unsubscribe-token.js';

/**
 * The hourly reminder job.
 *
 * It acts only on a saved, enabled reminder_settings row. A practice that has
 * never opened the screen has no row, so it is not quietly opted in by a
 * default — that is the failure this feature is specifically fixing.
 *
 * What it may send, and the caps:
 *
 *   visit-reminder   one per appointment time, inside the configured 24–168h
 *                    window: a visit that is moved is a new time to know about
 *   portal-message   at most one per patient per 24h, and only for a message
 *                    that arrived after the patient last signed in or was last
 *                    nudged
 *   follow-up        at most one per patient per 7 days, for a booking request
 *                    whose window has closed with no live appointment
 *
 * Delivery is serial and each patient is isolated: one provider failure is
 * logged, recorded as failed, and the loop moves on. It does not stop the next
 * patient.
 *
 * The email body is assembled by messages.ts from identifiers and links only.
 * This file never passes a diagnosis, visit reason, patient name, provider name
 * or appointment time to it.
 */

export type ReminderDb = Pick<Pool, 'query'>;

export interface ReminderCandidate {
  country?: 'CA' | 'GB' | 'US';
  practice_id:string;
  physician_id: string;
  patient_id: string;
  kind: NudgeKind;
  event_key: string;
  email: string;
  practice_name: string;
  include_clinic_name: boolean;
  sort_at: Date;
}

export interface ReminderJobDetail {
  settings: number;
  candidates: number;
  sent: number;
  failed: number;
  optedOut: number;
}

export interface ReminderJobOptions {
  db?: ReminderDb;
  mail?: (mail: Mail) => Promise<SendResult>;
  now?: Date;
  /** Where the patient signs in: the web app. */
  appUrl?: string;
  /** Where the unsubscribe link goes: this server, which answers it. */
  apiUrl?: string;
  /**
   * Optional scope for a single-clinician rerun or a test. The scheduled job
   * leaves it unset and processes every enabled practice.
   */
  physicianIds?: string[];
  manual?: { physician:string; reminder:string };
  log?: Pick<Console, 'error' | 'info'>;
}

const CANDIDATES_SQL = `
WITH settings AS (
  -- One enabled row per physician. A clinician who belongs to two practices
  -- edits both, but must not receive two emails for one appointment.
  SELECT DISTINCT ON (rs.physician_id)
         rs.physician_id, rs.practice_id, rs.visit_reminder_hours_before,
         rs.portal_message_nudge, rs.follow_up_nudge,
         -- A patient row carries no practice id, so there is no fact that says
         -- which of a multi-practice clinician's clinics this patient belongs
         -- to. Naming one of them would be a guess in an email, so the clinic
         -- name is included only when the account has a single enabled policy.
         (rs.include_clinic_name
          AND count(*) OVER (PARTITION BY rs.physician_id) = 1) AS include_clinic_name,
         p.name AS practice_name
    FROM public.reminder_settings rs
    JOIN public.practices p ON p.id = rs.practice_id
   WHERE rs.enabled AND rs.channel = 'email'
     AND p.country IN ('CA','GB')
     AND NOT EXISTS (SELECT 1 FROM private.preferred_practice(rs.physician_id) home WHERE home.country='US')
     AND ($2::uuid[] IS NULL OR rs.physician_id = ANY($2::uuid[]))
   ORDER BY rs.physician_id, rs.updated_at DESC
),
visit AS (
  SELECT s.physician_id, a.patient_id, 'visit-reminder'::text AS kind,
         reminded.event_key, pt.email,
         s.practice_name, s.include_clinic_name, a.scheduled_at AS sort_at
    FROM settings s
    JOIN public.appointments a ON a.physician_id = s.physician_id
    JOIN public.patients pt ON pt.id = a.patient_id AND pt.physician_id=a.physician_id
    -- The time is part of the key. Keyed on the appointment alone, a visit
    -- moved to another day after its reminder was never mentioned again.
    CROSS JOIN LATERAL (
      SELECT 'appointment:' || a.id || ':'
             || to_char(a.scheduled_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI') AS event_key
    ) reminded
   WHERE a.status IN ('scheduled', 'confirmed')
     AND NOT EXISTS (SELECT FROM public.consent_directives d WHERE d.patient_id=pt.id AND d.physician_id=a.physician_id
       AND d.effective_on<=($1::timestamptz AT TIME ZONE $4)::date AND (d.withdrawn_on IS NULL OR d.withdrawn_on>($1::timestamptz AT TIME ZONE $4)::date))
     AND ($3::uuid IS NULL OR lower(pt.preferred_contact_method) IN ('email','e-mail'))
     AND ($3::uuid IS NULL OR EXISTS(SELECT FROM public.appointment_reminders m WHERE m.id=$3 AND m.physician_id=a.physician_id
       AND m.appointment_id=a.id AND m.patient_id=pt.id AND m.patient_email=pt.email AND m.channel='email'
       AND m.status IN ('pending','failed') AND m.scheduled_for<=$1::timestamptz))
     AND NOT EXISTS (SELECT FROM private.visit_mail_reservations v WHERE v.event_key=reminded.event_key)
     AND a.scheduled_at > $1::timestamptz
     AND a.scheduled_at <= $1::timestamptz + (s.visit_reminder_hours_before * interval '1 hour')
     AND pt.archived_at IS NULL
     AND pt.email IS NOT NULL AND btrim(pt.email) <> ''
     AND NOT EXISTS (
       SELECT 1 FROM public.notification_log l
        WHERE l.patient_id = a.patient_id
          AND l.kind = 'visit-reminder'
          AND l.status = 'sent'
          -- The shorter key is from before the time was in it. Those visits
          -- have had their reminder and must not get a second one now.
          AND l.event_key IN (reminded.event_key, 'appointment:' || a.id)
     )
),
portal AS (
  SELECT DISTINCT ON (m.patient_id)
         s.physician_id, m.patient_id, 'portal-message'::text AS kind,
         'portal:' || m.id AS event_key, pt.email,
         s.practice_name, s.include_clinic_name, m.created_at AS sort_at
    FROM settings s
    JOIN public.portal_messages m
      ON m.physician_id = s.physician_id AND m.sender_type = 'physician'
    JOIN public.patients pt ON pt.id = m.patient_id
    JOIN public.patient_portal_accounts pa
      ON pa.patient_id = m.patient_id AND pa.is_active
   WHERE s.portal_message_nudge
     AND pt.archived_at IS NULL
     AND pt.email IS NOT NULL AND btrim(pt.email) <> ''
     -- Newer than the last time the patient signed in, and newer than the last
     -- nudge. The schema records sign-in, not a per-message read receipt, so
     -- this is the honest definition of "new and unread" available here.
     AND (pa.last_login_at IS NULL OR m.created_at > pa.last_login_at)
     AND m.created_at > COALESCE((
       SELECT max(l.sent_at) FROM public.notification_log l
        WHERE l.patient_id = m.patient_id
          AND l.kind = 'portal-message'
          AND l.status = 'sent'
     ), '-infinity'::timestamptz)
     AND NOT EXISTS (
       SELECT 1 FROM public.notification_log l
        WHERE l.patient_id = m.patient_id
          AND l.kind = 'portal-message'
          AND l.status = 'sent'
          AND l.sent_at > $1::timestamptz - interval '24 hours'
     )
   ORDER BY m.patient_id, m.created_at DESC, m.id DESC
),
follow_up AS (
  SELECT DISTINCT ON (r.patient_id)
         s.physician_id, r.patient_id, 'follow-up'::text AS kind,
         'booking:' || r.id AS event_key, pt.email,
         s.practice_name, s.include_clinic_name, r.through_day::timestamptz AS sort_at
    FROM settings s
    JOIN private.visit_booking_requests r ON r.physician_id = s.physician_id
    JOIN public.patients pt ON pt.id = r.patient_id
   WHERE s.follow_up_nudge
     AND r.withdrawn_at IS NULL
     AND r.through_day < public.clinic_today()
     AND pt.archived_at IS NULL
     AND pt.email IS NOT NULL AND btrim(pt.email) <> ''
     -- Booked means a live appointment is linked. A cancelled or no-show
     -- appointment is why the request needs rebooking, so it does not count.
     AND NOT EXISTS (
       SELECT 1
         FROM private.visit_booking_links l
         JOIN public.appointments a ON a.id = l.appointment_id
        WHERE l.request_id = r.id
          AND a.status IN ('scheduled', 'confirmed', 'completed')
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.notification_log l
        WHERE l.patient_id = r.patient_id
          AND l.kind = 'follow-up'
          AND l.status = 'sent'
          AND l.sent_at > $1::timestamptz - interval '7 days'
     )
   ORDER BY r.patient_id, r.through_day, r.id
),
candidates AS (
  SELECT * FROM visit
  UNION ALL
  SELECT * FROM portal
  UNION ALL
  SELECT * FROM follow_up
)
-- One email per patient per run. A due appointment reminder wins over a portal
-- nudge, which wins over a follow-up nudge; the others wait for a later hour.
SELECT DISTINCT ON (patient_id)
       physician_id, patient_id, kind, event_key, email,
       practice_name, include_clinic_name, sort_at,
       (SELECT s.practice_id FROM settings s WHERE s.physician_id=candidates.physician_id) AS practice_id,
       (SELECT p.country FROM public.practices p JOIN settings s ON s.practice_id=p.id WHERE s.physician_id=candidates.physician_id) AS country
  FROM candidates WHERE $3::uuid IS NULL OR kind='visit-reminder'
 ORDER BY patient_id,
          CASE kind WHEN 'visit-reminder' THEN 0 WHEN 'portal-message' THEN 1 ELSE 2 END,
          sort_at,
          event_key
 LIMIT 200
`;

const SETTINGS_COUNT_SQL = `
  SELECT count(DISTINCT physician_id)::int AS n
    FROM public.reminder_settings
   WHERE enabled AND channel = 'email'
     AND ($1::uuid[] IS NULL OR physician_id = ANY($1::uuid[]))
`;

export async function runReminderNudges(options: ReminderJobOptions = {}): Promise<ReminderJobDetail> {
  const db = options.db ?? adminPool;

  const now = options.now ?? new Date();
  const appUrl = options.appUrl ?? config.APP_URL ?? 'http://localhost:5173';
  const apiUrl = options.apiUrl ?? config.API_URL ?? 'http://localhost:8080';
  const log = options.log ?? console;

  const detail: ReminderJobDetail = {
    settings: 0,
    candidates: 0,
    sent: 0,
    failed: 0,
    optedOut: 0,
  };

  const physicians = options.manual ? [options.manual.physician] : (options.physicianIds ?? null);
  const settings = await db.query<{ n: number }>(SETTINGS_COUNT_SQL, [physicians]);
  detail.settings = settings.rows[0]?.n ?? 0;
  if (detail.settings === 0) return detail;

  const candidates = await db.query<ReminderCandidate>(CANDIDATES_SQL, [
    now.toISOString(),
    physicians,options.manual?.reminder??null,config.CLINIC_TIME_ZONE,
  ]);
  detail.candidates = candidates.rows.length;
  if (!candidates.rows.length) return detail;

  const patientIds = [...new Set(candidates.rows.map((row) => row.patient_id))];
  const optedOut = await db.query<{ patient_id: string }>(
    `SELECT patient_id FROM public.notification_optouts
      WHERE channel = 'email' AND patient_id = ANY($1::uuid[])`,
    [patientIds],
  );
  const optedOutIds = new Set(optedOut.rows.map((row) => row.patient_id));

  for (const candidate of candidates.rows) {
    if (optedOutIds.has(candidate.patient_id)) {
      detail.optedOut += 1;
      continue;
    }

    // Checked again immediately before this send. The batch above avoids work;
    // this is the check that makes the promise "every send checks it" true even
    // if the patient unsubscribed a moment ago.
    const stillOptedOut = await db.query<{ patient_id: string }>(
      `SELECT patient_id FROM public.notification_optouts
        WHERE patient_id = $1 AND channel = 'email'`,
      [candidate.patient_id],
    );
    if (stillOptedOut.rows.length) {
      detail.optedOut += 1;
      continue;
    }

    if (!options.mail && !process.env.RESEND_API_KEY?.trim()) {
      detail.failed++;
      continue;
    }
    const issued = issueUnsubscribeToken(candidate.patient_id, 'email', now.getTime());
    try {
      await db.query(
        `INSERT INTO public.notification_unsubscribe_tokens
           (token_id, patient_id, channel, expires_at)
         VALUES ($1, $2, 'email', $3)`,
        [issued.tokenId, candidate.patient_id, issued.expiresAt.toISOString()],
      );
    } catch {
      // Without a stored token the link would not work. Refusing to send is
      // better than sending a dead unsubscribe link. The fixed line carries no
      // patient id, address or driver detail.
      detail.failed += 1;
      log.error('[notifications] could not issue an unsubscribe token; message not sent');
      continue;
    }

    // Manual and hourly sends compete for the same appointment-time reservation.
    // Never redial the provider on an ambiguous network result.
    if (candidate.kind === 'visit-reminder') {
      const lock = await db.query(
        `INSERT INTO private.visit_mail_reservations(event_key,physician_id,patient_id)
       SELECT $1,$2,$3 FROM public.appointments a JOIN public.patients p ON p.id=a.patient_id AND p.physician_id=a.physician_id
       WHERE a.id=split_part($1,':',2)::uuid AND a.physician_id=$2 AND a.patient_id=$3 AND p.email=$4 AND p.archived_at IS NULL
       AND a.scheduled_at=$5 AND a.status IN ('scheduled','confirmed')
       AND EXISTS(SELECT FROM public.reminder_settings rs JOIN public.practices t ON t.id=rs.practice_id
        WHERE rs.enabled AND rs.channel='email' AND rs.practice_id=$6 AND rs.physician_id=$2
        AND t.country=$7 AND t.country IN ('CA','GB') AND a.scheduled_at<=$8::timestamptz+rs.visit_reminder_hours_before*interval '1 hour'
        AND (NOT $9::boolean OR (rs.include_clinic_name AND t.name=$10
          AND NOT EXISTS(SELECT FROM public.reminder_settings s WHERE s.physician_id=$2 AND s.enabled AND s.practice_id<>$6))))
       AND NOT EXISTS(SELECT FROM private.preferred_practice($2) home WHERE home.country='US')
       AND ($11::uuid IS NULL OR (lower(p.preferred_contact_method) IN ('email','e-mail') AND EXISTS(
        SELECT FROM public.appointment_reminders m WHERE m.id=$11 AND m.appointment_id=a.id AND m.physician_id=$2
        AND m.patient_id=$3 AND m.patient_email=$4 AND m.channel='email' AND m.status IN ('pending','failed') AND m.scheduled_for<=$8)))
       AND NOT EXISTS(SELECT FROM public.notification_optouts o WHERE o.patient_id=p.id AND o.channel='email')
       AND NOT EXISTS(SELECT FROM public.consent_directives d WHERE d.patient_id=p.id AND d.physician_id=a.physician_id AND d.effective_on<=($8::timestamptz AT TIME ZONE $12)::date AND (d.withdrawn_on IS NULL OR d.withdrawn_on>($8::timestamptz AT TIME ZONE $12)::date))
       ON CONFLICT DO NOTHING RETURNING event_key`,
        [
          candidate.event_key,
          candidate.physician_id,
          candidate.patient_id,
          candidate.email,
          candidate.sort_at,
          candidate.practice_id,
          candidate.country,
          now.toISOString(),
          candidate.include_clinic_name,
          candidate.practice_name,
          options.manual?.reminder ?? null,
          config.CLINIC_TIME_ZONE,
        ],
      );
      if (!lock.rowCount) continue;
    }
    const message = renderNudge({
      kind: candidate.kind,
      portalUrl: `${appUrl.replace(/\/$/, '')}/portal`,
      unsubscribeUrl: unsubscribeUrl(apiUrl, issued.token),
      clinicName: candidate.include_clinic_name ? candidate.practice_name : null,
    });

    let providerId: string | null = null;
    let status: 'sent' | 'failed' = 'sent';
    try {
      const payload = { to: candidate.email, subject: message.subject, text: message.text };
      const result = options.mail
        ? await options.mail(payload)
        : await sendClinicalMail(payload, candidate.country ?? 'US');
      if (!result.id?.trim()) throw new Error('Mail provider acceptance is unknown');
      providerId = result.id;
      detail.sent += 1;
    } catch {
      status = 'failed';
      detail.failed += 1;
      // Fixed text only. The provider's own error is deliberately not logged
      // here: a rejection can echo the request, and the request has an address
      // in it. The mailer already bounds and sanitises its own errors.
      log.error(`[notifications] ${candidate.kind} delivery failed; continuing with the next patient`);
    }

    try {
      if (providerId && candidate.kind === 'visit-reminder') {
        await db.query('UPDATE private.visit_mail_reservations SET provider_id=$2 WHERE event_key=$1', [
          candidate.event_key,
          providerId,
        ]);
      }
      if (candidate.kind === 'visit-reminder') {
        await db.query(
          `UPDATE public.appointment_reminders m SET status=$5,
            sent_at=CASE WHEN $5='sent' THEN now() END,
            error_message=CASE WHEN $5='failed' THEN 'mail_acceptance_unknown' END
          WHERE m.appointment_id=split_part($1,':',2)::uuid AND m.physician_id=$2 AND m.patient_id=$3 AND m.patient_email=$4
           AND m.channel='email' AND m.status IN ('pending','failed')
           AND EXISTS(SELECT FROM public.appointments a WHERE a.id=m.appointment_id AND a.physician_id=$2
             AND a.patient_id=$3 AND a.scheduled_at=$6)`,
          [
            candidate.event_key,
            candidate.physician_id,
            candidate.patient_id,
            candidate.email,
            status,
            candidate.sort_at,
          ],
        );
      }
      await db.query(
        `INSERT INTO public.notification_log
           (patient_id, physician_id, kind, channel, status, provider_message_id, event_key)
         VALUES ($1, $2, $3, 'email', $4, $5, $6)`,
        [
          candidate.patient_id,
          candidate.physician_id,
          candidate.kind,
          status,
          providerId,
          candidate.event_key,
        ],
      );
    } catch {
      if (status === 'sent') {
        // The mail left but the ledger write did not. Count it as sent: saying
        // otherwise would make the next run send a second copy.
        log.error(`[notifications] ${candidate.kind} was accepted but could not be logged`);
      } else {
        log.error(`[notifications] could not record a failed ${candidate.kind}`);
      }
    }
  }

  return detail;
}
