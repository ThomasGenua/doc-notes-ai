import { refuseLegacyEgress } from '../ai/legacy-egress.js';
import { timingSafeEqual } from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import { adminPool, connectWithoutActor } from '../db.js';
import { config } from '../config.js';
import { purgeEncounterAudio } from './purge-encounter-audio.js';
import { runVisitPacketPurge } from './purge-expired-visit-packets.js';
import { runReviewMetricsPurge } from './purge-review-metrics.js';
import { schedulerStatus } from './scheduler.js';
import { dataBoundaryRefusal, gatewayUrl } from '../ai/boundary.js';
import { chatModel, gatewayApiKey } from '../ai/providers.js';
import { chatFetch } from '../ai/canada-chat.js';
import { consentKindForCurrentGateway } from '../ai/consent.js';
import { reviewedAssessmentAndPlan } from '../clinical/note-body.js';
import { accountAccess, aiAllowanceRemains, aiEntryRefusal, aiSpendRefusal, type AccountAccess } from '../billing/access.js';
import { flashModel } from '../ai/models.js';

const GATEWAY = gatewayUrl();

/**
 * Scheduled equivalents of cron-briefs and cron-triage. Neither runs as a
 * particular user — they read across every physician's data on adminPool, no
 * withActor()/RLS scoping — so they cannot be protected by the bearer-token
 * `authenticate` middleware every other route uses. A shared secret is the
 * control instead, exactly as the edge function version was hardened to
 * require: platform JWT verification alone only proves the caller holds *a*
 * valid token, not that it is the scheduler, and both functions process PHI
 * across every practice on the system.
 *
 * Using adminPool here is load-bearing, not incidental: under
 * ENFORCE_DATABASE_RLS=true these queries have no actor to set
 * request.jwt.claims from, so on the ordinary `pool` role auth.uid() would be
 * NULL and every RLS-scoped SELECT/UPDATE would silently affect zero rows —
 * no error, just a cron job that quietly stops doing anything. That is a
 * worse failure mode than the outright denial adminPool avoids.
 *
 * Point your scheduler (cron, a managed scheduled-task service, etc.) at
 * these with the X-Cron-Secret header set to CRON_SECRET. Unset the secret
 * and both routes refuse every request — fail closed, not open.
 */
/**
 * Which of these clinicians' accounts may spend on a model call.
 *
 * These jobs run for everybody at once, with no request to refuse, so an
 * account whose subscription had ended, or that never had one, went on getting
 * a paid brief before every appointment. Asked up front and used to choose the
 * work, not to skip it afterwards: the queries below take the oldest rows
 * first, and rows that can never be processed would otherwise sit at the head
 * of the queue and hold everybody else's back.
 */
async function accountsThatMaySpend(physicianIds: string[]): Promise<Map<string, AccountAccess>> {
  const allowed = new Map<string, AccountAccess>();
  for (const id of new Set(physicianIds)) {
    const access = await accountAccess(id);
    if (!aiEntryRefusal(access) && (await aiAllowanceRemains(id, access))) allowed.set(id, access);
  }
  return allowed;
}

export function cronRoutes(app: Express): void {
  app.post('/cron/briefs', requireCronSecret, async (req, res) => {
    const boundary = dataBoundaryRefusal();
    if (boundary) return res.status(503).json({ error: boundary });
    const apiKey = gatewayApiKey();
    if (!apiKey) return res.status(503).json({ error: 'AI service is not configured' });

    const client = await connectWithoutActor();
    let generated = 0;
    const errors: string[] = [];

    try {
      const now = new Date();
      const horizon = new Date(now.getTime() + 60 * 60_000);

      const { rows: owners } = await client.query<{ physician_id: string }>(
        `SELECT DISTINCT physician_id FROM public.appointments
          WHERE scheduled_at >= $1 AND scheduled_at <= $2 AND status IN ('scheduled', 'confirmed')`,
        [now.toISOString(), horizon.toISOString()],
      );
      const spending = await accountsThatMaySpend(owners.map((o) => o.physician_id));

      const { rows: upcoming } = await client.query(
        `SELECT id, patient_id, physician_id, appointment_type, notes, scheduled_at
           FROM public.appointments
          WHERE scheduled_at >= $1 AND scheduled_at <= $2
            AND status IN ('scheduled', 'confirmed')
            AND physician_id = ANY($4::uuid[])
            AND (
              SELECT e.action = 'granted' AND e.consent_kind = $3
                FROM public.patient_ai_consent_events e
               WHERE e.patient_id = appointments.patient_id
               ORDER BY e.occurred_at DESC, e.created_at DESC, e.id DESC
               LIMIT 1
            ) = true
          LIMIT 50`,
        [now.toISOString(), horizon.toISOString(), consentKindForCurrentGateway(), [...spending.keys()]],
      );

      const ids = upcoming.map((a) => a.id);
      let needs = upcoming;
      if (ids.length > 0) {
        const { rows: existing } = await client.query(
          `SELECT appointment_id FROM public.appointment_briefs WHERE appointment_id = ANY($1)`,
          [ids],
        );
        const have = new Set(existing.map((b) => b.appointment_id));
        needs = upcoming.filter((a) => !have.has(a.id));
      }

      for (const appt of needs) {
        try {
          await refuseLegacyEgress({userId:appt.physician_id,email:''}, 'scheduled gateway');
          const [patient, problems, meds, labs, vitals, notes] = await Promise.all([
            client.query(
              `SELECT first_name, last_name, date_of_birth, gender, allergies, medical_history, current_medications
                 FROM public.patients WHERE id = $1`,
              [appt.patient_id],
            ),
            client.query(
              `SELECT problem_name, icd_code, status, severity FROM public.patient_problems WHERE patient_id = $1 LIMIT 20`,
              [appt.patient_id],
            ),
            client.query(
              `SELECT medication_name, dosage, frequency, status FROM public.prescriptions WHERE patient_id = $1 LIMIT 20`,
              [appt.patient_id],
            ),
            client.query(
              `SELECT test_name, value, unit, is_abnormal, test_date FROM public.lab_results
                WHERE patient_id = $1 ORDER BY test_date DESC LIMIT 10`,
              [appt.patient_id],
            ),
            client.query(
              `SELECT blood_pressure_systolic, blood_pressure_diastolic, heart_rate, weight, recorded_at
                 FROM public.vitals WHERE patient_id = $1 ORDER BY recorded_at DESC LIMIT 3`,
              [appt.patient_id],
            ),
            client.query(
              // The note body, not the diagnosis / treatment_plan columns: those
              // are the AI draft as attached and never follow the clinician's edits.
              `SELECT chief_complaint, notes, sections, created_at FROM public.patient_notes
                WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 2`,
              [appt.patient_id],
            ),
          ]);

          const ctx = {
            patient: patient.rows[0] ?? null,
            appointment_type: appt.appointment_type,
            appointment_notes: appt.notes,
            problems: problems.rows,
            medications: meds.rows,
            recent_labs: labs.rows,
            recent_vitals: vitals.rows,
            recent_notes: notes.rows.map((n) => ({
              chief_complaint: n.chief_complaint,
              ...reviewedAssessmentAndPlan(n.notes, n.sections),
              created_at: n.created_at,
            })),
          };

          // Counted against a trial's allowance, and stopped at it, before
          // the disclosure: a brief that is not sent is not recorded as sent.
          if (await aiSpendRefusal(appt.physician_id, spending.get(appt.physician_id)!)) continue;

          // Record the disclosure before making it. There is no session here,
          // so it is attributed to the appointment's physician with a null
          // actor — a system-initiated disclosure, which is exactly what it is.
          try {
            await client.query(`SELECT public.log_phi_disclosure($1, $2, $3, $4)`, [
              appt.physician_id,
              appt.patient_id,
              'ai:cron-briefs',
              JSON.stringify({
                provider: `${flashModel()} via ${new URL(GATEWAY).host}`,
                appointment_id: appt.id,
                sections: ['problems', 'medications', 'labs', 'vitals', 'notes'],
              }),
            ]);
          } catch {
            errors.push(`appt ${appt.id}: disclosure audit failed, skipped`);
            continue;
          }

          const aiResp = await chatFetch(GATEWAY, {
            method: 'POST',
            // This loop holds an admin pool connection; a hung gateway must
            // not hold it for the whole run.
            signal: AbortSignal.timeout(60_000),
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...chatModel(flashModel()),
              messages: [
                {
                  role: 'system',
                  content:
                    "You are a clinical pre-charting assistant. Given a patient's chart context for an upcoming appointment, write ONE concise paragraph (4-6 sentences) summarizing what the clinician needs to know before walking in: active problems, key meds, recent labs/vitals trends, allergies, last visit's plan, and anything outstanding. Be specific, no filler.",
                },
                {
                  role: 'user',
                  content: `Appointment: ${appt.appointment_type || 'visit'}${appt.notes ? ` — ${appt.notes}` : ''}\n\nChart:\n${JSON.stringify(ctx, null, 2)}`,
                },
              ],
            }),
          });

          if (!aiResp.ok) {
            errors.push(`appt ${appt.id}: ${aiResp.status}`);
            continue;
          }

          const data = (await aiResp.json()) as any;
          const brief = data.choices?.[0]?.message?.content?.trim();
          if (!brief) {
            errors.push(`appt ${appt.id}: empty brief`);
            continue;
          }

          await client.query(
            `INSERT INTO public.appointment_briefs (appointment_id, patient_id, physician_id, brief, generated_at)
             VALUES ($1, $2, $3, $4, now())
             ON CONFLICT (appointment_id) DO UPDATE SET brief = EXCLUDED.brief, generated_at = EXCLUDED.generated_at`,
            [appt.id, appt.patient_id, appt.physician_id, brief],
          );
          generated++;
        } catch (e) {
          errors.push(`appt ${appt.id}: ${e instanceof Error ? e.message : 'err'}`);
        }
      }

      req.log.info(`cron-briefs: generated ${generated}, errors ${errors.length}`);
      return res.json({ generated, errors });
    } finally {
      client.release();
    }
  });

  app.post('/cron/triage', requireCronSecret, async (req, res) => {
    const boundary = dataBoundaryRefusal();
    if (boundary) return res.status(503).json({ error: boundary });
    const apiKey = gatewayApiKey();
    if (!apiKey) return res.status(503).json({ error: 'AI service is not configured' });

    const client = await connectWithoutActor();
    let processed = 0;
    const errors: string[] = [];

    try {
      const { rows: owners } = await client.query<{ physician_id: string }>(
        `SELECT DISTINCT physician_id FROM public.portal_messages WHERE sender_type = 'patient' AND triaged_at IS NULL`,
      );
      const spending = await accountsThatMaySpend(owners.map((o) => o.physician_id));

      const { rows: messages } = await client.query(
        `SELECT id, subject, content, physician_id, patient_id FROM public.portal_messages
          WHERE sender_type = 'patient' AND triaged_at IS NULL
            AND physician_id = ANY($2::uuid[])
            AND (
              SELECT e.action = 'granted' AND e.consent_kind = $1
                FROM public.patient_ai_consent_events e
               WHERE e.patient_id = portal_messages.patient_id
               ORDER BY e.occurred_at DESC, e.created_at DESC, e.id DESC
               LIMIT 1
            ) = true
          ORDER BY created_at ASC LIMIT 25`,
        [consentKindForCurrentGateway(), [...spending.keys()]],
      );

      for (const m of messages) {
        try { await refuseLegacyEgress({userId:m.physician_id,email:''}, 'scheduled gateway'); }
        catch { errors.push('Scheduled transfer refused'); continue; }
        if (await aiSpendRefusal(m.physician_id, spending.get(m.physician_id)!)) continue;
        try {
          await client.query(`SELECT public.log_phi_disclosure($1, $2, $3, $4)`, [
            m.physician_id,
            m.patient_id,
            'ai:cron-triage',
            JSON.stringify({ provider: `${flashModel()} via ${new URL(GATEWAY).host}` }),
          ]);
        } catch {
          errors.push(`msg ${m.id}: disclosure audit failed, skipped`);
          continue;
        }

        const resp = await chatFetch(GATEWAY, {
          method: 'POST',
          signal: AbortSignal.timeout(60_000),
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...chatModel(flashModel()),
            messages: [
              {
                role: 'system',
                content:
                  'You are an inbox triage assistant for a clinical practice. Classify the patient portal message and draft a brief professional reply.\n\nCategories: clinical | refill | billing | admin\nUrgency: urgent (red flags, possible emergency) | high (same-day) | normal (1-2 days) | low (informational)',
              },
              { role: 'user', content: `Subject: ${m.subject}\n\n${m.content}` },
            ],
            tools: [
              {
                type: 'function',
                function: {
                  name: 'triage',
                  description: 'Triage a patient message',
                  parameters: {
                    type: 'object',
                    properties: {
                      category: { type: 'string', enum: ['clinical', 'refill', 'billing', 'admin'] },
                      urgency: { type: 'string', enum: ['urgent', 'high', 'normal', 'low'] },
                      suggested_reply: { type: 'string' },
                    },
                    required: ['category', 'urgency', 'suggested_reply'],
                    additionalProperties: false,
                  },
                },
              },
            ],
            tool_choice: { type: 'function', function: { name: 'triage' } },
          }),
        });

        if (!resp.ok) {
          errors.push(`msg ${m.id}: ${resp.status}`);
          continue;
        }

        const data = (await resp.json()) as any;
        const args = data.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
        if (!args) {
          errors.push(`msg ${m.id}: no tool_call`);
          continue;
        }

        const parsed = JSON.parse(args);
        await client.query(
          `UPDATE public.portal_messages
              SET category = $1, urgency = $2, suggested_reply = $3, triaged_at = now()
            WHERE id = $4`,
          [parsed.category, parsed.urgency, parsed.suggested_reply, m.id],
        );
        processed++;
      }

      req.log.info(`cron-triage: processed ${processed}, errors ${errors.length}`);
      return res.json({ processed, errors });
    } finally {
      client.release();
    }
  });

  // The endpoint 20260811120000's skip message has been telling operators to
  // call since the standalone cutover, which until now did not exist. Same
  // shared-secret guard as the other two: it deletes PHI across every
  // physician, so it must never be reachable by an ordinary session.
  app.post('/cron/purge-encounter-audio', requireCronSecret, purgeEncounterAudio);

  // Same guard, same reason: deletes stored visit-packet objects, reachable
  // across every physician on adminPool.
  app.post('/cron/purge-expired-visit-packets', requireCronSecret, async (req, res) => {
    try {
      const result = await runVisitPacketPurge({ dryRun: req.query.dryRun === 'true' });
      req.log.info(
        `cron-purge-expired-visit-packets: ${result.dryRun ? 'would purge' : 'purged'} ${result.purged}, failed ${result.failed}`,
      );
      res.json(result);
    } catch (err) {
      req.log.error({ err }, 'cron-purge-expired-visit-packets failed');
      res.status(500).json({ error: 'Purge failed' });
    }
  });

  // Same guard: deletes measurement rows across every physician on adminPool.
  app.post('/cron/purge-review-metrics', requireCronSecret, async (req, res) => {
    try {
      const result = await runReviewMetricsPurge({ dryRun: req.query.dryRun === 'true' });
      req.log.info(
        `cron-purge-review-metrics: retention ${result.retentionDays ?? 'unset'}, ` +
          `${result.dryRun ? 'would delete' : 'deleted'} ${result.sessions} sessions and ${result.events} events`,
      );
      res.json(result);
    } catch (err) {
      req.log.error({ err }, 'cron-purge-review-metrics failed');
      res.status(500).json({ error: 'Purge failed' });
    }
  });

  // Is anything actually running? Until issue #16 nothing could answer that,
  // which is how a system ends up with a retention policy that never applies
  // and no backups at all — both look identical to working ones from outside.
  //
  // Behind the cron secret rather than open: it reports whether this deployment
  // has backups, when they last succeeded, and what failed. That is a map of
  // where the gaps are, and it is not information to hand to an unauthenticated
  // caller. Same guard as the jobs themselves, so an operator who can run them
  // can check them.
  //
  // Returns 503 when anything is overdue, so a monitor can watch the status
  // code and never parse the body. An overdue backup should page someone; a
  // 200 with a sad field in it will not.
  app.get('/cron/status', requireCronSecret, async (req, res) => {
    try {
      const jobs = await schedulerStatus();
      const overdue = jobs.filter((j) => j.overdue).map((j) => j.job);
      res.status(overdue.length > 0 ? 503 : 200).json({
        status: overdue.length > 0 ? 'overdue' : 'ok',
        overdue,
        schedulerEnabled: process.env.SCHEDULER_DISABLED !== 'true',
        jobs,
      });
    } catch (err) {
      req.log.error({ err }, 'cron-status failed');
      res.status(500).json({ error: 'Could not read job status' });
    }
  });

  // One redacted operational summary for the external monitor. It exposes
  // counts and sizes, never email addresses, IP addresses or chart content.
  app.get('/ops/status', requireCronSecret, async (req, res) => {
    try {
      const [database, login, jobs] = await Promise.all([
        adminPool.query<{ bytes: string }>(
          `SELECT pg_database_size(current_database())::text AS bytes`,
        ),
        adminPool.query<{ failures: string; max_by_address: string }>(
          `WITH failures AS (
             SELECT ip_address, count(*)::int AS n
               FROM public.login_attempts
              WHERE succeeded = false
                AND created_at >= now() - interval '15 minutes'
              GROUP BY ip_address
           )
           SELECT COALESCE(sum(n), 0)::text AS failures,
                  COALESCE(max(n), 0)::text AS max_by_address
             FROM failures`,
        ),
        schedulerStatus(),
      ]);

      const failures = Number(login.rows[0]?.failures ?? 0);
      const maxByAddress = Number(login.rows[0]?.max_by_address ?? 0);
      const overdue = jobs.filter((job) => job.overdue).map((job) => job.job);
      const loginWarning = maxByAddress >= Math.ceil(config.LOGIN_IP_FAILURE_THRESHOLD * 0.8);
      const degraded = overdue.length > 0 || loginWarning;

      return void res.status(degraded ? 503 : 200).json({
        status: degraded ? 'degraded' : 'ok',
        databaseBytes: Number(database.rows[0]?.bytes ?? 0),
        failedLogins15m: failures,
        maxFailedLoginsByAddress15m: maxByAddress,
        failedLoginWarning: loginWarning,
        overdueJobs: overdue,
      });
    } catch (err) {
      req.log.error({ err }, 'ops-status failed');
      return void res.status(500).json({ error: 'Could not read operational status' });
    }
  });
}

/**
 * Was a plugin-scoped preHandler hook, which covered every route in this file
 * automatically. Express has no such encapsulation, so the guard is named and
 * applied explicitly to each route above — an app.use() here would instead
 * attach it to every route registered after this module, and a route added to
 * this file later that forgets the argument is unauthenticated with nothing to
 * flag it. Keep the two together.
 *
 * Fails closed: with CRON_SECRET unset there is no value a caller can present
 * that passes, so both routes refuse every request rather than falling open.
 */
function requireCronSecret(req: Request, res: Response, next: NextFunction): void {
  const secret = config.CRON_SECRET;
  const provided = req.headers['x-cron-secret'];

  if (!secret || typeof provided !== 'string' || !secretMatches(provided, secret)) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  next();
}

function secretMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
