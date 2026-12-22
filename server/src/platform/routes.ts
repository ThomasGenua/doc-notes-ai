import { codingJurisdictionOf } from '../ai/codingJurisdiction.js';
import { randomUUID } from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { adminPool, type Executor } from '../db.js';
import { loadOntarioIndex, snapshotNotice } from '../clinical/ontario-formulary.js';
import { authenticate, limiter } from '../middleware.js';
import { endAccessElsewhere, revokeAllSessions } from '../auth/service.js';
import { changePassword, validatePassword } from '../auth/registration.js';
import { hashPassword } from '../auth/password.js';
import { REFRESH_COOKIE, refreshCookieOptions } from '../auth/cookies.js';
import { AuthError } from '../auth/service.js';
import { config } from '../config.js';
import { encryptOscarCredential } from '../oscar/credentials.js';
import { normalizeOscarBaseUrl } from '../oscar/url.js';
import { initialOscarCapabilities } from '../oscar/capabilities.js';
import { recordPlatformAudit } from './audit.js';
import { requireSuperadmin } from './authorization.js';
import { sendAccountMail } from '../email/mailer.js';
import { accessForAccounts, CLINIC_SEAT_JOIN, type AccountAccess } from '../billing/access.js';

const uuid = z.string().uuid();
const accountStatus = z.object({ active: z.boolean(), reason: z.string().trim().min(3).max(240) });
const roleChange = z.object({ role: z.enum(['doctor', 'superadmin']) });
const verificationChange = z.object({
  status: z.enum(['verified', 'rejected', 'needs_more_information', 'suspended', 'pending']),
  reason: z.string().trim().min(3).max(500),
});
const organizationCreate = z.object({
  name: z.string().trim().min(2).max(160),
  country: z.string().trim().min(2).max(8).optional(),
  subdivision: z.string().trim().max(100).optional(),
});
const createAdmin = z.object({
  email: z.string().email().max(320),
  password: z.string().min(8).max(512),
  fullName: z.string().trim().min(2).max(160),
});
const changeOwnPassword = z.object({
  currentPassword: z.string().min(1).max(512),
  newPassword: z.string().min(8).max(512),
  code: z.string().max(64).optional(),
});
const integrationCreate = z.object({
  practiceId: z.string().uuid(),
  displayName: z.string().trim().min(1).max(120),
  baseUrl: z.string().url(),
  timeZone: z.string().trim().min(1).max(80).default('UTC').refine(isTimeZone, 'Use a valid IANA time zone'),
  mode: z.enum(['live', 'test']),
  adapterProfile: z.enum(['oscar_rest_v1']).optional(),
  clientKey: z.string().trim().min(1).max(500).optional(),
  clientSecret: z.string().trim().min(1).max(1000).optional(),
  apiVersion: z.string().trim().max(80).optional(),
}).refine((value) => Boolean(value.clientKey) === Boolean(value.clientSecret), {
  message: 'Provide both the OSCAR client key and client secret',
  path: ['clientSecret'],
});

function queryText(req: Request, key: string): string {
  const value = req.query[key];
  return typeof value === 'string' ? value.trim() : '';
}

function pagination(req: Request, defaultSize = 20, maxSize = 100): { page: number; pageSize: number; offset: number } {
  const page = Math.max(1, Number.parseInt(queryText(req, 'page') || '1', 10) || 1);
  const pageSize = Math.min(maxSize, Math.max(1, Number.parseInt(queryText(req, 'pageSize') || String(defaultSize), 10) || defaultSize));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

async function sendSuspensionEmail(userId: string, email: string, reason: string): Promise<void> {
  // The target may already be suspended. Use the platform actor's lookup of the same preferred membership.
  const {rows} = await adminPool.query('SELECT country FROM private.preferred_practice($1)',[userId]);
  const country = codingJurisdictionOf(rows[0]?.country);
  await sendAccountMail(email,{kind:'accountSuspended',accountEmail:email,reason,country});
}

/**
 * Setup saves the licence number on the profile and the province on the
 * account (auth.updateUser), so the province is read from both. A profile
 * edited in Settings can also carry one.
 */
const WHERE_THEY_PRACTISE = `
  COALESCE(prof.country, u.user_metadata->>'country') AS country,
  COALESCE(prof.province, u.user_metadata->>'province') AS province`;

/** A number was typed, and it is more than spaces. `prof` is the account's profile. */
const HAS_LICENCE_NUMBER = `(NULLIF(btrim(prof.license_number), '') IS NOT NULL)`;

/**
 * An account that is a clinic's office staff and nothing else: a place in a
 * clinic as staff, none as a clinician, no finished clinician setup and no
 * licence number. `u` is the account.
 *
 * Every account's role is "doctor" unless it is an administrator, so without
 * this a receptionist is a doctor who gave no licence and never subscribed.
 * These are the signs that decide where an account starts (frontdesk/
 * arrival-rule.ts), without the one about keeping patients: nothing here asks
 * about a patient.
 */
const OFFICE_STAFF = `(
  EXISTS (SELECT 1 FROM public.practice_members sm WHERE sm.user_id=u.id AND sm.role='staff')
  AND NOT EXISTS (SELECT 1 FROM public.practice_members cm WHERE cm.user_id=u.id AND cm.is_active AND cm.role<>'staff')
  AND NOT EXISTS (SELECT 1 FROM public.onboarding_progress op WHERE op.user_id=u.id AND op.completed #>> '{scribe_v1,status}' = 'completed')
  AND NOT EXISTS (SELECT 1 FROM public.profiles sp WHERE sp.user_id=u.id AND NULLIF(btrim(sp.license_number), '') IS NOT NULL)
)`;

/**
 * Which accounts a licence filter names. `to_review` is what there is to do:
 * waiting, with a number to check. `no_number` is waiting with nothing to
 * check, because the number is optional at setup; office staff are not in it,
 * having no licence to give. Any other value is the stored status itself, and
 * `all` is everything.
 */
const LICENCE_FILTER = `(
  $1='all'
  OR ($1='to_review' AND u.professional_verification_status='pending' AND ${HAS_LICENCE_NUMBER})
  OR ($1='no_number' AND u.professional_verification_status='pending' AND NOT ${HAS_LICENCE_NUMBER} AND NOT ${OFFICE_STAFF})
  OR u.professional_verification_status=$1
)`;

/**
 * The licence number an administrator last verified for the account, from the
 * record of that decision.
 *
 * A clinician can change the number in Settings. The database then returns the
 * account to "pending" on its own (require_reverification_after_credential_change),
 * and this is what lets the console say why it is back in the queue: the
 * number on file is not the one that was checked.
 */
const LAST_VERIFIED_LICENCE = `
  LEFT JOIN LATERAL (
    SELECT a.detail->>'licence' AS license_number
      FROM public.platform_audit_events a
     WHERE a.target_type='user' AND a.target_id=u.id AND a.event_type='DOCTOR_VERIFIED'
     ORDER BY a.created_at DESC LIMIT 1
  ) verified ON true`;

/**
 * What an account may do, in the columns the administrator's tables show.
 * The same rule that decides each of that account's requests (billing/
 * access-rule.ts), so the console cannot say "subscribed" about an account the
 * server is refusing, or "no plan" about one that is on its free notes.
 */
function accessColumns(access: AccountAccess | undefined) {
  return {
    access_level: access?.level ?? 'none',
    access_reason: access?.reason ?? 'no_plan',
    trial_note_limit: access?.trial?.noteLimit ?? null,
    trial_notes_used: access?.trial?.notesUsed ?? null,
    trial_finish_until: access?.trial?.finishUntil ?? null,
    payment_due_by: access?.paymentDueBy ?? null,
  };
}

async function withAccess<T extends Record<string, unknown>>(rows: T[], idOf: (row: T) => string): Promise<Array<T & ReturnType<typeof accessColumns>>> {
  const access = await accessForAccounts(rows.map(idOf));
  return rows.map((row) => ({ ...row, ...accessColumns(access.get(idOf(row))) }));
}

export function dashboardMetrics(db: Executor) {
  return db.query(`
    SELECT
      (SELECT count(*)::int FROM public.users) AS total_users,
      (SELECT count(*)::int FROM public.users WHERE is_active) AS active_users,
      (SELECT count(*)::int FROM public.users WHERE created_at >= now() - interval '7 days') AS signups_last_7_days,
      (SELECT count(*)::int FROM public.gptdoc_subscriptions WHERE status='active' AND plan_key IN ('pro_monthly','pro_yearly')) AS active_subscriptions,
      (SELECT count(*)::int FROM public.gptdoc_subscriptions WHERE plan_key='pro_monthly' AND status='active') AS monthly_subscriptions,
      (SELECT count(*)::int FROM public.gptdoc_subscriptions WHERE plan_key='pro_yearly' AND status='active') AS annual_subscriptions,
      (SELECT count(*)::int FROM public.gptdoc_subscriptions WHERE status='active' AND plan_key IN ('pro_monthly','pro_yearly')) AS pro_users,
      (SELECT count(*)::int FROM public.users u ${CLINIC_SEAT_JOIN}
        WHERE u.platform_role='doctor' AND NOT ${OFFICE_STAFF}
          AND COALESCE(c.clinic_status, '') NOT IN ('active','past_due')
          AND NOT EXISTS (SELECT 1 FROM public.gptdoc_subscriptions s
                           WHERE s.user_id=u.id AND s.plan_key IN ('pro_monthly','pro_yearly')
                             AND s.status NOT IN ('incomplete','incomplete_expired'))) AS never_subscribed,
      (SELECT count(DISTINCT paying.practice_id)::int FROM (
         SELECT practice_id FROM public.practice_subscriptions WHERE status IN ('active','past_due')
         UNION ALL
         SELECT practice_id FROM public.practice_staff_subscriptions WHERE status IN ('active','past_due')) paying) AS paying_clinics,
      (SELECT COALESCE(sum(seats), 0)::int FROM public.practice_subscriptions WHERE status IN ('active','past_due')) AS clinician_seats,
      (SELECT COALESCE(sum(seats), 0)::int FROM public.practice_staff_subscriptions WHERE status IN ('active','past_due')) AS staff_seats,
      ((SELECT count(*) FROM public.practice_subscriptions WHERE status='past_due')
        + (SELECT count(*) FROM public.practice_staff_subscriptions WHERE status='past_due'))::int AS past_due_clinic_plans,
      (SELECT count(*)::int FROM public.gptdoc_subscriptions WHERE plan_key IN ('pro_monthly','pro_yearly') AND status='past_due') AS past_due_subscriptions,
      (SELECT count(*)::int FROM public.gptdoc_subscriptions WHERE plan_key IN ('pro_monthly','pro_yearly') AND status IN ('canceled','unpaid','paused')) AS ended_subscriptions,
      (SELECT count(*)::int FROM public.users u LEFT JOIN public.profiles prof ON prof.user_id=u.id
        WHERE u.platform_role='doctor' AND u.professional_verification_status='pending' AND ${HAS_LICENCE_NUMBER}) AS pending_verifications,
      (SELECT count(*)::int FROM public.users u LEFT JOIN public.profiles prof ON prof.user_id=u.id
        WHERE u.platform_role='doctor' AND u.professional_verification_status='pending' AND NOT ${HAS_LICENCE_NUMBER} AND NOT ${OFFICE_STAFF}) AS no_licence_number,
      (SELECT count(*)::int FROM public.users WHERE platform_role='doctor' AND professional_verification_status='verified') AS verified_doctors,
      (SELECT count(*)::int FROM public.users WHERE platform_role='doctor' AND professional_verification_status='rejected') AS rejected_doctors,
      (SELECT count(*)::int FROM public.users WHERE professional_verification_status='suspended' OR is_active=false) AS suspended_doctors
  `);
}

/**
 * The administrator's console: who has signed up, whose licence is verified,
 * who is subscribed or on free notes, suspending an account and restoring it,
 * what the scheduler and Stripe last reported, and a record of what an
 * administrator did. Account and billing metadata only: no route here reads a
 * patient, a note or a transcript.
 *
 * Every request is checked against the database for an active Superadmin, so a
 * removed role or a suspension takes effect on the next request and not when a
 * token expires. Every change is written to platform_audit_events.
 */
export function platformAdminRoutes(app: Express): void {
  app.use('/admin', authenticate, requireSuperadmin);
  // An administrator at work changes a handful of accounts. Anything faster is
  // not a person.
  const changes = limiter(30, 60_000);

  app.get('/admin/session', (req, res) => {
    res.json({ role: 'superadmin', userId: req.actor.userId });
  });

  app.get('/admin/dashboard', async (_req, res) => {
    const [{ rows: metricRows }, { rows: issues }] = await Promise.all([
      dashboardMetrics(adminPool),
      adminPool.query(`
        SELECT source, category, reason, occurred_at FROM (
          -- A webhook's reason is a code (billing/subscription-routes.ts), never
          -- a message. A job's error can be one, so only that it failed is said.
          SELECT 'stripe'::text source, 'webhook_failure'::text category, last_error reason, received_at occurred_at
            FROM public.stripe_webhook_events WHERE status='failed'
          UNION ALL
          SELECT 'scheduler', 'job_failure', NULL, started_at
            FROM public.scheduled_job_runs WHERE outcome='failure'
        ) issue ORDER BY occurred_at DESC LIMIT 12
      `),
    ]);
    const formulary = await loadOntarioIndex().then(i => snapshotNotice(i.effective))
      .catch(() => ({state:'unavailable', effective:null, lastUsable:null}));
    res.json({ metrics: metricRows[0], recentSystemIssues: issues, formulary });
  });

  
  const sortDirection = (req: { query?: Record<string, unknown> }) =>
    String(req.query?.sortDir ?? req.query?.direction ?? 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  const usersOrderBy = (req: { query?: Record<string, unknown> }) => {
    const key = String(req.query?.sortBy ?? req.query?.orderBy ?? 'registered').toLowerCase();
    const dir = sortDirection(req);
    const map: Record<string, string> = {
      name: `LOWER(COALESCE(u.user_metadata->>'full_name', u.email))`,
      email: 'LOWER(u.email)',
      status: 'u.is_active',
      role: 'u.platform_role',
      plan: `LOWER(COALESCE(s.plan_key, 'none'))`,
      registered: 'u.created_at',
      reg_date: 'u.created_at',
      created_at: 'u.created_at',
      verification: 'u.professional_verification_status',
      last_sign_in: 'u.last_sign_in_at',
    };
    return `${map[key] ?? 'u.created_at'} ${dir} NULLS LAST, u.email ASC`;
  };

  const verificationsOrderBy = (req: { query?: Record<string, unknown> }) => {
    const key = String(req.query?.sortBy ?? req.query?.orderBy ?? 'registered').toLowerCase();
    const dir = sortDirection(req);
    const map: Record<string, string> = {
      name: `LOWER(COALESCE(u.user_metadata->>'full_name', u.email))`,
      doctor: `LOWER(COALESCE(u.user_metadata->>'full_name', u.email))`,
      email: 'LOWER(u.email)',
      licence: `LOWER(COALESCE(prof.license_number, ''))`,
      license: `LOWER(COALESCE(prof.license_number, ''))`,
      status: 'u.professional_verification_status',
      subscription: `LOWER(COALESCE(s.status, 'inactive'))`,
      plan: `LOWER(COALESCE(s.plan_key, ''))`,
      registered: 'u.created_at',
      reg_date: 'u.created_at',
      created_at: 'u.created_at',
      deadline: 'u.professional_verification_deadline',
    };
    return `${map[key] ?? 'u.created_at'} ${dir} NULLS LAST, u.email ASC`;
  };

app.get('/admin/users', async (req, res) => {
    const search = queryText(req, 'search').slice(0, 120);
    const status = queryText(req, 'status');
    const role = queryText(req, 'role');
    const { page, pageSize, offset } = pagination(req);
    const countResult = await adminPool.query<{ total: number }>(
      `SELECT count(*)::int AS total
         FROM public.users u
         LEFT JOIN public.profiles prof ON prof.user_id=u.id
        WHERE ($1='' OR u.email ILIKE '%'||$1||'%'
          OR COALESCE(u.user_metadata->>'full_name','') ILIKE '%'||$1||'%'
          OR COALESCE(prof.license_number,'') ILIKE '%'||$1||'%')
          AND ($2='' OR ($2='active' AND u.is_active) OR ($2='suspended' AND NOT u.is_active))
          AND ($3='' OR u.platform_role=$3)`,
      [search, status, role],
    );
    const { rows } = await adminPool.query(
      `SELECT u.id, u.email, u.user_metadata->>'full_name' AS name, u.is_active,
              u.platform_role, u.professional_verification_status,
              u.professional_verification_deadline,u.professional_verified_at,u.created_at,
              u.email_confirmed_at, ${OFFICE_STAFF} AS office_staff,
              prof.specialty,${WHERE_THEY_PRACTISE},
              prof.licensing_college,prof.license_number,
              verified.license_number AS last_verified_license_number,
              u.last_sign_in_at, COALESCE(s.plan_key,'none') AS plan_key,
              COALESCE(s.status,'inactive') AS subscription_status,
              COALESCE(org.organizations, ARRAY[]::text[]) AS organizations,
              COALESCE(conn.connected_integrations,0)::int AS connected_integrations
         FROM public.users u
         LEFT JOIN public.profiles prof ON prof.user_id=u.id
         LEFT JOIN public.gptdoc_subscriptions s ON s.user_id=u.id
         LEFT JOIN LATERAL (
           SELECT array_agg(p.name ORDER BY p.name) organizations
             FROM public.practice_members pm JOIN public.practices p ON p.id=pm.practice_id
            WHERE pm.user_id=u.id AND pm.is_active
         ) org ON true
         LEFT JOIN LATERAL (
           SELECT count(*) connected_integrations FROM public.oscar_provider_connections c
            WHERE c.user_id=u.id AND c.status='connected'
         ) conn ON true
         ${LAST_VERIFIED_LICENCE}
        WHERE ($1='' OR u.email ILIKE '%'||$1||'%'
          OR COALESCE(u.user_metadata->>'full_name','') ILIKE '%'||$1||'%'
          OR COALESCE(prof.license_number,'') ILIKE '%'||$1||'%')
          AND ($2='' OR ($2='active' AND u.is_active) OR ($2='suspended' AND NOT u.is_active))
          AND ($3='' OR u.platform_role=$3)
        ORDER BY ${usersOrderBy(req)}
        LIMIT $4 OFFSET $5`,
      [search, status, role, pageSize, offset],
    );
    res.json({ users: await withAccess(rows, (row) => row.id as string), total: countResult.rows[0]?.total ?? 0, page, pageSize });
  });

  app.get('/admin/users/:id', async (req, res) => {
    const targetId = uuid.parse(req.params.id);
    const { rows } = await adminPool.query(
      `SELECT u.id, u.email, u.user_metadata->>'full_name' AS name, u.is_active,
              u.platform_role, u.professional_verification_status,
              u.professional_verification_deadline, u.professional_verified_at,
              u.professional_verification_notes, u.created_at, u.last_sign_in_at,
              u.email_confirmed_at, ${OFFICE_STAFF} AS office_staff,
              prof.specialty, ${WHERE_THEY_PRACTISE},
              prof.licensing_college, prof.license_number,
              verified.license_number AS last_verified_license_number,
              COALESCE(s.plan_key,'none') AS plan_key,
              COALESCE(s.status,'inactive') AS subscription_status,
              s.current_period_end, s.cancel_at_period_end, s.stripe_customer_id, s.stripe_subscription_id,
              COALESCE(org.organizations, ARRAY[]::text[]) AS organizations
         FROM public.users u
         LEFT JOIN public.profiles prof ON prof.user_id=u.id
         LEFT JOIN public.gptdoc_subscriptions s ON s.user_id=u.id
         LEFT JOIN LATERAL (
           SELECT array_agg(p.name ORDER BY p.name) organizations
             FROM public.practice_members pm JOIN public.practices p ON p.id=pm.practice_id
            WHERE pm.user_id=u.id AND pm.is_active
         ) org ON true
         ${LAST_VERIFIED_LICENCE}
        WHERE u.id=$1`,
      [targetId],
    );
    if (!rows[0]) { res.status(404).json({ error: 'User not found' }); return; }
    const signIns = await adminPool.query(
      `SELECT created_at, succeeded, failure_reason, ip_address
         FROM public.login_attempts
        WHERE user_id=$1 OR (user_id IS NULL AND email=$2)
        ORDER BY created_at DESC
        LIMIT 5`,
      [targetId, rows[0].email],
    );
    const [user] = await withAccess([rows[0]], (row) => row.id as string);
    res.json({ user, recentSignIns: signIns.rows });
  });

  app.patch('/admin/users/:id/status', changes, async (req, res) => {
    const targetId = uuid.parse(req.params.id);
    const input = accountStatus.parse(req.body);
    if (targetId === req.actor.userId && !input.active) {
      res.status(409).json({ error: 'You cannot suspend your own account' });
      return;
    }
    const prior = await adminPool.query<{ id: string; email: string; name: string | null; platform_role: string }>(
      `SELECT id, email, user_metadata->>'full_name' AS name, platform_role FROM public.users WHERE id=$1`,
      [targetId],
    );
    if (!prior.rows[0]) { res.status(404).json({ error: 'User not found' }); return; }
    if (prior.rows[0].platform_role === 'superadmin' && !input.active) {
      res.status(409).json({ error: 'Suspend doctor accounts from Users; demote Superadmins first if needed' });
      return;
    }
    const result = await adminPool.query<{ id: string }>(
      `UPDATE public.users SET
          is_active=$2,
          professional_verification_status=CASE WHEN $2=false THEN 'suspended' ELSE professional_verification_status END,
          professional_verification_notes=CASE WHEN $2=false THEN $3 ELSE professional_verification_notes END,
          updated_at=now()
        WHERE id=$1 RETURNING id`,
      [targetId, input.active, input.reason],
    );
    if (!result.rows[0]) { res.status(404).json({ error: 'User not found' }); return; }
    if (!input.active) {
      await revokeAllSessions(targetId, 'platform_admin_suspension');
      try {
        await sendSuspensionEmail(targetId, prior.rows[0].email, input.reason);
      } catch (err) {
        console.error('suspension email failed', err);
      }
    } else {
      // Reactivate: move off suspended verification if needed
      await adminPool.query(
        `UPDATE public.users SET professional_verification_status='pending', updated_at=now()
          WHERE id=$1 AND professional_verification_status='suspended'`,
        [targetId],
      );
    }
    await recordPlatformAudit({
      actorUserId: req.actor.userId,
      eventType: input.active ? 'ACCOUNT_REACTIVATED' : 'ACCOUNT_SUSPENDED',
      targetType: 'user',
      targetId,
      outcome: 'success',
      detail: { reason: input.reason },
    });
    res.json({ id: targetId, active: input.active });
  });

  app.patch('/admin/users/:id/professional-verification', changes, async (req, res) => {
    const targetId = uuid.parse(req.params.id);
    const input = verificationChange.parse(req.body);
    // "Verified" is a statement about a licence number. With none on file there
    // is nothing it could be a statement about.
    const licence = input.status === 'verified'
      ? (await adminPool.query<{ license_number: string | null }>(
          `SELECT NULLIF(btrim(license_number), '') AS license_number FROM public.profiles WHERE user_id=$1`, [targetId],
        )).rows[0]?.license_number ?? null
      : null;
    if (input.status === 'verified' && !licence) {
      const known = await adminPool.query(`SELECT 1 FROM public.users WHERE id=$1 AND platform_role='doctor'`, [targetId]);
      if (!known.rows[0]) { res.status(404).json({ error: 'Doctor account not found' }); return; }
      res.status(409).json({
        error: 'This account has not given a licence number, so there is nothing to verify. Ask for it, then verify.',
        code: 'no_licence_on_file',
      });
      return;
    }
    const { rows } = await adminPool.query<{ id: string; previous_status: string; email: string; name: string | null }>(
      `WITH prior AS (
         SELECT id,professional_verification_status,email,user_metadata->>'full_name' AS name
           FROM public.users
          WHERE id=$1 AND platform_role='doctor'
          FOR UPDATE
       ),
       changed AS (
         UPDATE public.users u
            SET professional_verification_status=$2,
                professional_verified_at=CASE WHEN $2='verified' THEN now() ELSE NULL END,
                professional_verification_notes=$3,
                is_active=CASE WHEN $2='suspended' THEN false ELSE u.is_active END,
                updated_at=now()
           FROM prior
          WHERE u.id=prior.id
         RETURNING u.id,prior.professional_verification_status, prior.email, prior.name
       )
       SELECT id,professional_verification_status AS previous_status, email, name FROM changed`,
      [targetId, input.status, input.reason],
    );
    const changed = rows[0];
    if (!changed) {
      res.status(404).json({ error: 'Doctor account not found' });
      return;
    }
    if (input.status === 'suspended') {
      await revokeAllSessions(targetId, 'professional_verification_suspended');
      try { await sendSuspensionEmail(targetId, changed.email, input.reason); } catch (err) { console.error('suspension email failed', err); }
    }
    // Rejected doctors may sign in again to resubmit credentials — do not revoke on reject.
    const eventType =
      input.status === 'verified' ? 'DOCTOR_VERIFIED'
      : input.status === 'rejected' ? 'DOCTOR_VERIFICATION_REJECTED'
      : input.status === 'needs_more_information' ? 'DOCTOR_VERIFICATION_NEEDS_MORE_INFORMATION'
      : input.status === 'suspended' ? 'DOCTOR_VERIFICATION_SUSPENDED'
      : 'DOCTOR_VERIFICATION_PENDING';
    await recordPlatformAudit({
      actorUserId: req.actor.userId,
      eventType,
      targetType: 'user',
      targetId,
      outcome: 'success',
      // The number that was checked, so a later change of number can be told
      // from the one this decision was about.
      detail: { from: changed.previous_status, to: input.status, ...(licence ? { licence } : {}) },
    });
    res.json({ id: targetId, status: input.status });
  });

  app.get('/admin/verifications', async (req, res) => {
    const status = queryText(req, 'status') || 'to_review';
    const { page, pageSize, offset } = pagination(req);
    const countResult = await adminPool.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM public.users u
         LEFT JOIN public.profiles prof ON prof.user_id=u.id
        WHERE u.platform_role='doctor' AND ${LICENCE_FILTER}`,
      [status],
    );
    const { rows } = await adminPool.query(
      `SELECT u.id, u.email, u.user_metadata->>'full_name' AS name,
              u.professional_verification_status AS verification_status,
              u.professional_verification_deadline AS submitted_or_deadline,
              u.professional_verified_at, u.professional_verification_notes,
              u.created_at, u.is_active, ${OFFICE_STAFF} AS office_staff,
              prof.specialty, ${WHERE_THEY_PRACTISE},
              prof.licensing_college, prof.license_number,
              verified.license_number AS last_verified_license_number,
              COALESCE(s.plan_key, null) AS plan_key,
              COALESCE(s.status, 'inactive') AS subscription_status
         FROM public.users u
         LEFT JOIN public.profiles prof ON prof.user_id=u.id
         LEFT JOIN public.gptdoc_subscriptions s ON s.user_id=u.id
         ${LAST_VERIFIED_LICENCE}
        WHERE u.platform_role='doctor'
          AND ${LICENCE_FILTER}
        ORDER BY ${verificationsOrderBy(req)}
        LIMIT $2 OFFSET $3`,
      [status, pageSize, offset],
    );
    res.json({ verifications: await withAccess(rows, (row) => row.id as string), total: countResult.rows[0]?.total ?? 0, page, pageSize });
  });

  app.get('/admin/subscriptions', async (req, res) => {
    const { page, pageSize, offset } = pagination(req);
    const countResult = await adminPool.query<{ total: number }>(`SELECT count(*)::int AS total FROM public.users`);
    const { rows } = await adminPool.query(`
      SELECT u.id AS user_id,u.email,u.user_metadata->>'full_name' AS name,
             COALESCE(s.plan_key,'none') AS plan_key,COALESCE(s.status,'inactive') AS status,
             s.current_period_start,s.current_period_end,s.cancel_at_period_end,
             s.stripe_customer_id,s.stripe_subscription_id, ${OFFICE_STAFF} AS office_staff
        FROM public.users u LEFT JOIN public.gptdoc_subscriptions s ON s.user_id=u.id
       ORDER BY u.created_at DESC
       LIMIT $1 OFFSET $2
    `, [pageSize, offset]);
    res.json({ subscriptions: await withAccess(rows, (row) => row.user_id as string), total: countResult.rows[0]?.total ?? 0, page, pageSize });
  });

  /**
   * The clinics, and what each one pays for: its clinic plan (a seat per
   * clinician) and its office staff seats, next to how many of each it has.
   * Those that pay for something first. A clinic's plans belong to the clinic
   * and not to an account, so the subscriptions list above has neither.
   */
  app.get('/admin/clinics', async (req, res) => {
    const { page, pageSize, offset } = pagination(req);
    const [countResult, { rows }] = await Promise.all([
      adminPool.query<{ total: number }>(`SELECT count(*)::int AS total FROM public.practices`),
      adminPool.query(`
        SELECT p.id, p.name, p.country, p.created_at,
               owner.email AS owner_email, owner.name AS owner_name,
               (SELECT count(*)::int FROM public.practice_members m
                 WHERE m.practice_id=p.id AND m.is_active AND m.role<>'staff') AS clinicians,
               (SELECT count(*)::int FROM public.practice_members m
                 WHERE m.practice_id=p.id AND m.is_active AND m.role='staff') AS office_staff,
               ps.status AS clinic_status, ps.seats AS clinic_seats,
               ps.current_period_end AS clinic_period_end, ps.cancel_at_period_end AS clinic_cancels,
               ss.status AS staff_status, ss.seats AS staff_seats,
               ss.current_period_end AS staff_period_end, ss.cancel_at_period_end AS staff_cancels,
               COALESCE(ps.stripe_customer_id, ss.stripe_customer_id) AS stripe_customer_id
          FROM public.practices p
          LEFT JOIN public.practice_subscriptions ps ON ps.practice_id=p.id
          LEFT JOIN public.practice_staff_subscriptions ss ON ss.practice_id=p.id
          LEFT JOIN LATERAL (
            SELECT u.email, u.user_metadata->>'full_name' AS name
              FROM public.practice_members m JOIN public.users u ON u.id=m.user_id
             WHERE m.practice_id=p.id AND m.is_active AND m.role='owner'
             ORDER BY m.joined_at, m.user_id LIMIT 1
          ) owner ON true
         ORDER BY (COALESCE(ps.status, ss.status) IS NULL), p.created_at DESC, p.id
         LIMIT $1 OFFSET $2`,
        [pageSize, offset]),
    ]);
    res.json({ clinics: rows, total: countResult.rows[0]?.total ?? 0, page, pageSize });
  });

  app.get('/admin/system', async (req, res) => {
    const { page, pageSize, offset } = pagination(req, 15);
    const [{ rows: jobs }, { rows: jobsCount }, { rows: webhooks }, { rows: webhooksCount }] = await Promise.all([
      adminPool.query(`SELECT job,started_at,finished_at,outcome,(error IS NOT NULL) AS has_error FROM public.scheduled_job_runs ORDER BY started_at DESC LIMIT $1 OFFSET $2`, [pageSize, offset]),
      adminPool.query(`SELECT count(*)::int AS total FROM public.scheduled_job_runs`),
      adminPool.query(`SELECT event_id,event_type,status,received_at,processed_at,(last_error IS NOT NULL) AS has_error,last_error AS reason FROM public.stripe_webhook_events ORDER BY received_at DESC LIMIT $1 OFFSET $2`, [pageSize, offset]),
      adminPool.query(`SELECT count(*)::int AS total FROM public.stripe_webhook_events`),
    ]);
    res.json({
      database: 'reachable',
      jobs, jobsTotal: jobsCount[0]?.total ?? 0,
      stripeWebhooks: webhooks, stripeWebhooksTotal: webhooksCount[0]?.total ?? 0,
      page, pageSize,
    });
  });

  app.get('/admin/audit', async (req, res) => {
    const eventType = queryText(req, 'eventType').slice(0, 100);
    const { page, pageSize, offset } = pagination(req);
    const countResult = await adminPool.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM public.platform_audit_events a WHERE ($1='' OR a.event_type=$1)`,
      [eventType],
    );
    const { rows } = await adminPool.query(
      `SELECT a.id,a.event_type,a.target_type,a.target_id,a.practice_id,a.outcome,a.detail,a.created_at,
              u.email AS actor_email,p.name AS organization_name,
              t.email AS target_email
         FROM public.platform_audit_events a
         LEFT JOIN public.users u ON u.id=a.actor_user_id
         LEFT JOIN public.practices p ON p.id=a.practice_id
         LEFT JOIN public.users t ON a.target_type='user' AND t.id=a.target_id
        WHERE ($1='' OR a.event_type=$1)
        ORDER BY a.created_at DESC
        LIMIT $2 OFFSET $3`,
      [eventType, pageSize, offset],
    );
    res.json({ events: rows, total: countResult.rows[0]?.total ?? 0, page, pageSize });
  });

  app.post('/admin/me/password', limiter(config.LOGIN_REQUESTS_PER_MINUTE, 60_000), async (req, res) => {
    const input = changeOwnPassword.parse(req.body);
    const changedAt = new Date();
    let session;
    try {
      session = await changePassword(req.actor.userId, input, {
        ip: req.ip,
        userAgent: req.headers['user-agent']?.slice(0, 512),
      });
    } catch (err) {
      if (err instanceof AuthError) {
        if (err.retryAfterSeconds !== undefined) res.set('Retry-After', String(err.retryAfterSeconds));
        res.status(err.status).json({ error: err.message, code: err.code, retryAfterSeconds: err.retryAfterSeconds });
        return;
      }
      throw err;
    }
    await recordPlatformAudit({
      actorUserId: req.actor.userId,
      eventType: 'ADMIN_PASSWORD_CHANGED',
      targetType: 'user',
      targetId: req.actor.userId,
      outcome: 'success',
      detail: {},
    });
    res.once('finish', () => void endAccessElsewhere(req.actor.userId, changedAt));
    res.cookie(REFRESH_COOKIE, session.refreshToken, refreshCookieOptions)
      .json({ changed: true, accessToken: session.accessToken, user: session.user });
  });


  // Last, after every route above. A request these routes cannot read (a
  // malformed id, a missing reason) is the caller's mistake and is answered as
  // one. Without this it reached the general handler as an unknown error and
  // was reported, and logged, as the server failing.
  app.use('/admin', refuseUnreadableRequests);
}

/** A request body or id that did not pass its schema: 400, with nothing echoed back. */
function refuseUnreadableRequests(error: unknown, _req: Request, res: Response, next: NextFunction): void {
  if (error instanceof z.ZodError) {
    res.status(400).json({ error: 'That request could not be read. Check the values and try again.', code: 'invalid_request' });
    return;
  }
  next(error);
}

/**
 * Administrator routes that are written and tested but NOT part of the running
 * server: nothing in app.ts registers them, and platform/routes.test.ts mounts
 * them only under NODE_ENV=test. They rely on the guard platformAdminRoutes
 * installs on /admin, so they must be registered after it.
 *
 *   - Changing an account's role, and creating another administrator. One
 *     administrator is the owner; a second way to make administrators is a
 *     second way for a stolen session to make one.
 *   - Organizations and OSCAR connections. The pilot is one clinician per
 *     account, and OSCAR filing is not switched on.
 *
 * DO NOT MOUNT `POST /admin/organizations/clear` AS IT STANDS. It deletes every
 * practice and every membership on the system in one request, with no
 * confirmation, and runs its "transaction" on the pool, where BEGIN and COMMIT
 * can land on different connections. It is here because its tests are.
 */
export function preparedPlatformAdminRoutes(app: Express): void {
  app.patch('/admin/users/:id/role', async (req, res) => {
    const targetId = uuid.parse(req.params.id);
    const input = roleChange.parse(req.body);
    if (targetId === req.actor.userId && input.role !== 'superadmin') {
      res.status(409).json({ error: 'You cannot remove your own Superadmin role' });
      return;
    }
    const result = await adminPool.query<{ id: string; previous_role: string }>(
      `WITH prior AS (SELECT id, platform_role FROM public.users WHERE id=$1 FOR UPDATE),
       changed AS (UPDATE public.users u SET platform_role=$2, updated_at=now() FROM prior WHERE u.id=prior.id RETURNING u.id, prior.platform_role)
       SELECT id, platform_role AS previous_role FROM changed`,
      [targetId, input.role],
    );
    if (!result.rows[0]) { res.status(404).json({ error: 'User not found' }); return; }
    if (input.role === 'superadmin') {
      await adminPool.query(
        `UPDATE public.users SET
           email_confirmed_at=COALESCE(email_confirmed_at, now()),
           is_active=true,
           professional_verification_status='verified',
           professional_verified_at=COALESCE(professional_verified_at, now()),
           professional_verification_deadline=now() + interval '100 years',
           updated_at=now()
         WHERE id=$1`,
        [targetId],
      );
      await adminPool.query(
        `INSERT INTO public.gptdoc_subscriptions (user_id, status, plan_key)
         VALUES ($1,'active','pro_monthly')
         ON CONFLICT (user_id) DO UPDATE SET status='active', plan_key='pro_monthly'`,
        [targetId],
      );
    }
    await recordPlatformAudit({ actorUserId: req.actor.userId, eventType: 'USER_ROLE_CHANGED', targetType: 'user', targetId, outcome: 'success', detail: { from: result.rows[0].previous_role, to: input.role } });
    res.json({ id: targetId, role: input.role });
  });

  app.get('/admin/organizations', async (req, res) => {
    const { page, pageSize, offset } = pagination(req);
    const countResult = await adminPool.query<{ total: number }>(`SELECT count(*)::int AS total FROM public.practices`);
    const { rows } = await adminPool.query(`
      SELECT p.id, p.name, p.country, p.subdivision, p.created_at,
             count(DISTINCT pm.user_id)::int AS member_count,
             count(DISTINCT i.id)::int AS integration_count,
             count(DISTINCT i.id) FILTER (WHERE i.status='connected')::int AS connected_integrations
        FROM public.practices p
        LEFT JOIN public.practice_members pm ON pm.practice_id=p.id AND pm.is_active
        LEFT JOIN public.oscar_integrations i ON i.practice_id=p.id
       GROUP BY p.id ORDER BY p.created_at DESC
       LIMIT $1 OFFSET $2
    `, [pageSize, offset]);
    res.json({ organizations: rows, total: countResult.rows[0]?.total ?? 0, page, pageSize });
  });

  app.post('/admin/organizations', async (req, res) => {
    const input = organizationCreate.parse(req.body);
    const id = randomUUID();
    const { rows } = await adminPool.query(
      `INSERT INTO public.practices (id, name, country, subdivision)
       VALUES ($1,$2,COALESCE($3,'CA'),$4)
       RETURNING id, name, country, subdivision, created_at`,
      [id, input.name, input.country ?? null, input.subdivision ?? null],
    );
    await recordPlatformAudit({
      actorUserId: req.actor.userId,
      eventType: 'ORGANIZATION_CREATED',
      targetType: 'practice',
      targetId: id,
      practiceId: id,
      outcome: 'success',
      detail: { name: input.name },
    });
    res.status(201).json({
      ...rows[0],
      member_count: 0,
      integration_count: 0,
      connected_integrations: 0,
    });
  });

  app.post('/admin/organizations/clear', async (req, res) => {
    // Destructive admin maintenance: remove all organizations and dependent OSCAR config.
    await adminPool.query('BEGIN');
    try {
      await adminPool.query(`DELETE FROM public.oscar_note_syncs`);
      await adminPool.query(`DELETE FROM public.oscar_sync_events`);
      await adminPool.query(`DELETE FROM public.oscar_provider_connections`);
      await adminPool.query(`DELETE FROM public.oscar_integrations`);
      await adminPool.query(`DELETE FROM public.practice_members`);
      await adminPool.query(`DELETE FROM public.practices`);
      await adminPool.query('COMMIT');
    } catch (err) {
      await adminPool.query('ROLLBACK');
      throw err;
    }
    await recordPlatformAudit({
      actorUserId: req.actor.userId,
      eventType: 'ORGANIZATIONS_CLEARED',
      targetType: 'practice',
      targetId: req.actor.userId,
      outcome: 'success',
      detail: {},
    });
    res.json({ cleared: true });
  });

  app.get('/admin/integrations', async (_req, res) => {
    const { rows } = await adminPool.query(`
      SELECT i.id, i.practice_id, p.name AS organization_name, i.display_name,
             i.base_url, i.time_zone, i.mode, i.status, i.api_version,i.adapter_profile,
             i.capabilities,i.created_at,
             i.last_success_at, i.last_failure_at, i.last_failure_category,
             i.last_connection_test_at,i.last_connection_test_status,
             i.last_connection_test_error_category,
             COALESCE(c.provider_count,0)::int AS provider_count,
             COALESCE(c.connected_provider_count,0)::int AS connected_provider_count,
             COALESCE(c.requires_reauth,false) AS requires_reauth,
             COALESCE(s.successful_note_writes,0)::int AS successful_note_writes,
             COALESCE(s.failed_note_writes,0)::int AS failed_note_writes,
             COALESCE(s.unresolved_unknown,0)::int AS unresolved_unknown,
             s.oldest_unresolved_unknown_hours
        FROM public.oscar_integrations i
        JOIN public.practices p ON p.id=i.practice_id
        LEFT JOIN LATERAL (
          SELECT count(*) AS provider_count,
                 count(*) FILTER (WHERE status='connected') AS connected_provider_count,
                 bool_or(status='requires_reauth') AS requires_reauth
            FROM public.oscar_provider_connections
           WHERE integration_id=i.id
        ) c ON true
        LEFT JOIN LATERAL (
          SELECT count(*) FILTER (WHERE status='SENT') AS successful_note_writes,
                 count(*) FILTER (WHERE status IN ('FAILED','UNKNOWN')) AS failed_note_writes,
                 -- An UNKNOWN write is only outstanding until a person records
                 -- what they found; a reconciled row is history, not a queue.
                 count(*) FILTER (WHERE status='UNKNOWN' AND reconciled_at IS NULL) AS unresolved_unknown,
                 round(EXTRACT(EPOCH FROM now()-min(COALESCE(last_attempt_at,created_at))
                       FILTER (WHERE status='UNKNOWN' AND reconciled_at IS NULL))/3600,1)
                   AS oldest_unresolved_unknown_hours
            FROM public.oscar_note_syncs
           WHERE integration_id=i.id
        ) s ON true
       ORDER BY i.created_at DESC
    `);
    const integrations = rows.map(({ unresolved_unknown, oldest_unresolved_unknown_hours, ...row }) => ({
      ...row,
      unresolvedUnknown: unresolved_unknown,
      oldestUnresolvedUnknownHours: oldest_unresolved_unknown_hours === null
        ? null
        : Number(oldest_unresolved_unknown_hours),
      capabilities: row.mode === 'live' && !config.OSCAR_LIVE_MODE_ENABLED
        ? initialOscarCapabilities('live')
        : row.capabilities,
    }));
    res.json({ integrations, liveModeEnabled: config.OSCAR_LIVE_MODE_ENABLED });
  });

  app.post('/admin/integrations', async (req, res) => {
    const input = integrationCreate.parse(req.body);
    if (input.mode === 'live' && !config.OSCAR_LIVE_MODE_ENABLED) {
      res.status(403).json({
        error: 'Live OSCAR is disabled until an authorized clinic installation completes vendor and sandbox qualification.',
        code: 'live_mode_disabled',
      });
      return;
    }
    if (input.mode === 'test' && !config.OSCAR_TEST_MODE_ENABLED) {
      res.status(403).json({ error: 'The Mock/Test OSCAR adapter is not enabled on this server' });
      return;
    }
    if (input.mode === 'live' && (!input.clientKey || !input.clientSecret)) {
      res.status(400).json({ error: 'A registered client key and secret are required for a live OSCAR integration' });
      return;
    }
    const id = randomUUID();
    const baseUrl = normalizeOscarBaseUrl(input.baseUrl);
    const adapterProfile = input.mode === 'test' ? 'mock_test' : (input.adapterProfile ?? 'oscar_rest_v1');
    const clientKeyCiphertext = input.clientKey ? encryptOscarCredential(input.clientKey, `integration:${id}:client-key`) : null;
    const clientSecretCiphertext = input.clientSecret ? encryptOscarCredential(input.clientSecret, `integration:${id}:client-secret`) : null;
    const { rows } = await adminPool.query(
      `INSERT INTO public.oscar_integrations
         (id,practice_id,display_name,base_url,time_zone,mode,status,adapter_profile,
          client_key_ciphertext,client_secret_ciphertext,api_version,configured_by,capabilities)
       SELECT $1,$2,$3,$4,$5,$6,'ready',$7,$8,$9,$10,$11,$12::jsonb
        WHERE EXISTS (SELECT 1 FROM public.practices WHERE id=$2)
       RETURNING id,practice_id,display_name,base_url,time_zone,mode,status,adapter_profile,api_version,capabilities,created_at`,
      [id, input.practiceId, input.displayName, baseUrl, input.timeZone, input.mode, adapterProfile,
        clientKeyCiphertext, clientSecretCiphertext, input.apiVersion ?? null,
        req.actor.userId, JSON.stringify(initialOscarCapabilities(input.mode))],
    );
    if (!rows[0]) { res.status(404).json({ error: 'Organization not found' }); return; }
    await recordPlatformAudit({ actorUserId: req.actor.userId, eventType: 'OSCAR_CONNECTION_CREATED', targetType: 'oscar_integration', targetId: id, practiceId: input.practiceId, outcome: 'success', detail: { mode: input.mode, displayName: input.displayName } });
    res.status(201).json(rows[0]);
  });

  app.patch('/admin/integrations/:id/status', async (req, res) => {
    const id = uuid.parse(req.params.id);
    const input = z.object({ status: z.enum(['ready', 'disconnected']) }).parse(req.body);
    const { rows } = await adminPool.query<{ id: string; practice_id: string }>(
      `UPDATE public.oscar_integrations SET status=$2,updated_at=now() WHERE id=$1 RETURNING id,practice_id`,
      [id, input.status],
    );
    if (!rows[0]) { res.status(404).json({ error: 'Integration not found' }); return; }
    if (input.status === 'disconnected') {
      await adminPool.query(`UPDATE public.oscar_provider_connections SET status='revoked',access_token_ciphertext=NULL,access_token_secret_ciphertext=NULL,revoked_at=now(),updated_at=now() WHERE integration_id=$1`, [id]);
    }
    await recordPlatformAudit({ actorUserId: req.actor.userId, eventType: input.status === 'disconnected' ? 'OSCAR_CONNECTION_REVOKED' : 'OSCAR_CONNECTION_ENABLED', targetType: 'oscar_integration', targetId: id, practiceId: rows[0].practice_id, outcome: 'success' });
    res.json({ id, status: input.status });
  });

  app.post('/admin/admins', async (req, res) => {
    const input = createAdmin.parse(req.body);
    const problem = validatePassword(input.password);
    if (problem) { res.status(400).json({ error: problem }); return; }
    const encrypted = await hashPassword(input.password);
    const id = randomUUID();
    try {
      await adminPool.query(
        `INSERT INTO public.users
           (id, email, encrypted_password, email_confirmed_at, is_active, platform_role,
            professional_verification_status, professional_verified_at, professional_verification_deadline, user_metadata)
         VALUES ($1, lower($2), $3, now(), true, 'superadmin', 'verified', now(), now() + interval '100 years', $4)`,
        [id, input.email, encrypted, JSON.stringify({ full_name: input.fullName, country: 'CA' })],
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : '';
      if (message.includes('unique') || message.includes('duplicate')) {
        res.status(409).json({ error: 'An account with that email already exists' });
        return;
      }
      throw err;
    }
    try {
      await adminPool.query(
        `INSERT INTO public.profiles (user_id, full_name, specialty, license_number, country, province, licensing_college)
         VALUES ($1,$2,'Administration','PLATFORM-ADMIN','CA','ON','N/A')
         ON CONFLICT (user_id) DO NOTHING`,
        [id, input.fullName],
      );
    } catch { /* optional */ }
    try {
      await adminPool.query(
        `INSERT INTO public.gptdoc_subscriptions (user_id, status, plan_key)
         VALUES ($1,'active','pro_monthly')
         ON CONFLICT (user_id) DO UPDATE SET status='active', plan_key='pro_monthly'`,
        [id],
      );
    } catch { /* optional */ }
    await recordPlatformAudit({
      actorUserId: req.actor.userId,
      eventType: 'ADMIN_USER_CREATED',
      targetType: 'user',
      targetId: id,
      outcome: 'success',
      detail: { email: input.email.toLowerCase() },
    });
    res.status(201).json({ id, email: input.email.toLowerCase(), role: 'superadmin' });
  });

  app.use('/admin', refuseUnreadableRequests);
}
