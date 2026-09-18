import { randomUUID } from 'node:crypto';
import type { Express, Request } from 'express';
import { z } from 'zod';
import { adminPool } from '../db.js';
import { authenticate } from '../middleware.js';
import { revokeAllSessions } from '../auth/service.js';
import { config } from '../config.js';
import { encryptOscarCredential } from '../oscar/credentials.js';
import { normalizeOscarBaseUrl } from '../oscar/url.js';
import { initialOscarCapabilities } from '../oscar/capabilities.js';
import { recordPlatformAudit } from './audit.js';
import { requireSuperadmin } from './authorization.js';

const uuid = z.string().uuid();
const accountStatus = z.object({ active: z.boolean(), reason: z.string().trim().min(3).max(240) });
const roleChange = z.object({ role: z.enum(['doctor', 'superadmin']) });
const verificationChange = z.object({
  status: z.enum(['verified', 'rejected', 'needs_more_information', 'suspended', 'pending']),
  reason: z.string().trim().min(3).max(500),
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

export function platformAdminRoutes(app: Express): void {
  app.use('/admin', authenticate, requireSuperadmin);

  app.get('/admin/session', (req, res) => {
    res.json({ role: 'superadmin', userId: req.actor.userId });
  });

  app.get('/admin/dashboard', async (_req, res) => {
    const [{ rows: metricRows }, { rows: activity }, { rows: issues }] = await Promise.all([
      adminPool.query(`
        SELECT
          (SELECT count(*)::int FROM public.users) AS total_users,
          (SELECT count(*)::int FROM public.users WHERE is_active) AS active_users,
          (SELECT count(*)::int FROM public.gptdoc_subscriptions WHERE status = 'active') AS active_subscriptions,
          (SELECT count(*)::int FROM public.users u LEFT JOIN public.gptdoc_subscriptions s ON s.user_id=u.id WHERE s.user_id IS NULL OR s.status IS DISTINCT FROM 'active') AS unsubscribed_users,
          (SELECT count(*)::int FROM public.gptdoc_subscriptions WHERE plan_key='pro_monthly' AND status='active') AS monthly_subscriptions,
          (SELECT count(*)::int FROM public.gptdoc_subscriptions WHERE plan_key='pro_yearly' AND status='active') AS annual_subscriptions,
          (SELECT count(*)::int FROM public.users WHERE professional_verification_status='pending') AS pending_verifications,
          (SELECT count(*)::int FROM public.users WHERE professional_verification_status='verified') AS verified_doctors,
          (SELECT count(*)::int FROM public.users WHERE professional_verification_status='rejected') AS rejected_doctors,
          (SELECT count(*)::int FROM public.users WHERE professional_verification_status='suspended' OR is_active=false) AS suspended_doctors,
          (SELECT count(*)::int FROM public.oscar_integrations WHERE status='connected') AS connected_oscar_installations,
          (SELECT count(*)::int FROM public.oscar_provider_connections WHERE status='connected') AS successful_oscar_connections,
          (SELECT count(*)::int FROM public.oscar_provider_connections WHERE status IN ('error','incomplete','requires_reauth')) AS failed_oscar_connections
      `),
      adminPool.query(`
        SELECT e.event_type, e.outcome, e.error_category, e.created_at,
               i.display_name AS integration_name, p.name AS organization_name
          FROM public.oscar_sync_events e
          JOIN public.oscar_integrations i ON i.id=e.integration_id
          JOIN public.practices p ON p.id=i.practice_id
         ORDER BY e.created_at DESC LIMIT 12
      `),
      adminPool.query(`
        SELECT source, category, occurred_at FROM (
          SELECT 'oscar'::text source, COALESCE(error_category,'integration_failure') category, created_at occurred_at
            FROM public.oscar_sync_events WHERE outcome='failure'
          UNION ALL
          SELECT 'stripe', 'webhook_failure', received_at
            FROM public.stripe_webhook_events WHERE status='failed'
          UNION ALL
          SELECT 'scheduler', 'job_failure', started_at
            FROM public.scheduled_job_runs WHERE outcome='failure'
        ) issue ORDER BY occurred_at DESC LIMIT 12
      `),
    ]);
    res.json({ metrics: metricRows[0], recentIntegrationActivity: activity, recentSystemIssues: issues });
  });

  app.get('/admin/users', async (req, res) => {
    const search = queryText(req, 'search').slice(0, 120);
    const status = queryText(req, 'status');
    const role = queryText(req, 'role');
    const { rows } = await adminPool.query(
      `SELECT u.id, u.email, u.user_metadata->>'full_name' AS name, u.is_active,
              u.platform_role, u.professional_verification_status,
              u.professional_verification_deadline,u.professional_verified_at,u.created_at,
              prof.specialty,prof.country,prof.province,
              prof.licensing_college,prof.license_number,
              u.last_sign_in_at, COALESCE(s.plan_key,'free') AS plan_key,
              COALESCE(s.status,'active') AS subscription_status,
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
        WHERE ($1='' OR u.email ILIKE '%'||$1||'%'
          OR COALESCE(u.user_metadata->>'full_name','') ILIKE '%'||$1||'%'
          OR COALESCE(prof.license_number,'') ILIKE '%'||$1||'%'
          OR COALESCE(prof.licensing_college,'') ILIKE '%'||$1||'%')
          AND ($2='' OR ($2='active' AND u.is_active) OR ($2='suspended' AND NOT u.is_active))
          AND ($3='' OR u.platform_role=$3)
        ORDER BY u.created_at DESC LIMIT 100`,
      [search, status, role],
    );
    res.json({ users: rows });
  });

  app.patch('/admin/users/:id/status', async (req, res) => {
    const targetId = uuid.parse(req.params.id);
    const input = accountStatus.parse(req.body);
    if (targetId === req.actor.userId && !input.active) {
      res.status(409).json({ error: 'You cannot suspend your own account' });
      return;
    }
    const result = await adminPool.query<{ id: string }>(
      `UPDATE public.users SET is_active=$2, updated_at=now() WHERE id=$1 RETURNING id`,
      [targetId, input.active],
    );
    if (!result.rows[0]) { res.status(404).json({ error: 'User not found' }); return; }
    if (!input.active) await revokeAllSessions(targetId, 'platform_admin_suspension');
    await recordPlatformAudit({ actorUserId: req.actor.userId, eventType: input.active ? 'ACCOUNT_REACTIVATED' : 'ACCOUNT_SUSPENDED', targetType: 'user', targetId, outcome: 'success', detail: { reason: input.reason } });
    res.json({ id: targetId, active: input.active });
  });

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
    await recordPlatformAudit({ actorUserId: req.actor.userId, eventType: 'USER_ROLE_CHANGED', targetType: 'user', targetId, outcome: 'success', detail: { from: result.rows[0].previous_role, to: input.role } });
    res.json({ id: targetId, role: input.role });
  });

  app.patch('/admin/users/:id/professional-verification', async (req, res) => {
    const targetId = uuid.parse(req.params.id);
    const input = verificationChange.parse(req.body);
    const { rows } = await adminPool.query<{
      id: string;
      previous_status: string;
    }>(
      `WITH prior AS (
         SELECT id,professional_verification_status
           FROM public.users
          WHERE id=$1 AND platform_role='doctor'
          FOR UPDATE
       ),
       changed AS (
         UPDATE public.users u
            SET professional_verification_status=$2,
                professional_verified_at=CASE WHEN $2='verified' THEN now() ELSE NULL END,
                professional_verification_notes=$3,
                updated_at=now()
           FROM prior
          WHERE u.id=prior.id
         RETURNING u.id,prior.professional_verification_status
       )
       SELECT id,professional_verification_status AS previous_status FROM changed`,
      [targetId, input.status, input.reason],
    );
    const changed = rows[0];
    if (!changed) {
      res.status(404).json({ error: 'Doctor account not found' });
      return;
    }
    if (input.status === 'rejected' || input.status === 'suspended') {
      await revokeAllSessions(targetId, input.status === 'suspended' ? 'professional_verification_suspended' : 'professional_verification_rejected');
    }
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
      // The complete review note stays on the doctor account for authorized
      // reviewers. Audit records only need the state transition and must not
      // become a second store for professional-registration information.
      detail: { from: changed.previous_status, to: input.status },
    });
    res.json({ id: targetId, status: input.status });
  });

  app.get('/admin/verifications', async (req, res) => {
    const status = queryText(req, 'status') || 'pending';
    const { rows } = await adminPool.query(
      `SELECT u.id, u.email, u.user_metadata->>'full_name' AS name,
              u.professional_verification_status AS verification_status,
              u.professional_verification_deadline AS submitted_or_deadline,
              u.professional_verified_at, u.professional_verification_notes,
              u.created_at,
              prof.specialty, prof.country, prof.province,
              prof.licensing_college, prof.license_number,
              COALESCE(s.plan_key, null) AS plan_key,
              COALESCE(s.status, 'inactive') AS subscription_status
         FROM public.users u
         LEFT JOIN public.profiles prof ON prof.user_id=u.id
         LEFT JOIN public.gptdoc_subscriptions s ON s.user_id=u.id
        WHERE u.platform_role='doctor'
          AND ($1='all' OR u.professional_verification_status=$1)
        ORDER BY
          CASE WHEN u.professional_verification_status='pending' THEN 0 ELSE 1 END,
          u.professional_verification_deadline ASC NULLS LAST,
          u.created_at ASC
        LIMIT 200`,
      [status],
    );
    res.json({ verifications: rows });
  });

  app.get('/admin/organizations', async (_req, res) => {
    const { rows } = await adminPool.query(`
      SELECT p.id, p.name, p.country, p.subdivision, p.created_at,
             count(DISTINCT pm.user_id)::int AS member_count,
             count(DISTINCT i.id)::int AS integration_count,
             count(DISTINCT i.id) FILTER (WHERE i.status='connected')::int AS connected_integrations
        FROM public.practices p
        LEFT JOIN public.practice_members pm ON pm.practice_id=p.id AND pm.is_active
        LEFT JOIN public.oscar_integrations i ON i.practice_id=p.id
       GROUP BY p.id ORDER BY p.created_at DESC
    `);
    res.json({ organizations: rows });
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
             COALESCE(s.failed_note_writes,0)::int AS failed_note_writes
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
                 count(*) FILTER (WHERE status IN ('FAILED','UNKNOWN')) AS failed_note_writes
            FROM public.oscar_note_syncs
           WHERE integration_id=i.id
        ) s ON true
       ORDER BY i.created_at DESC
    `);
    res.json({ integrations: rows });
  });

  app.post('/admin/integrations', async (req, res) => {
    const input = integrationCreate.parse(req.body);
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

  app.get('/admin/subscriptions', async (_req, res) => {
    const { rows } = await adminPool.query(`
      SELECT u.id AS user_id,u.email,u.user_metadata->>'full_name' AS name,
             COALESCE(s.plan_key,'free') AS plan_key,COALESCE(s.status,'active') AS status,
             s.current_period_start,s.current_period_end,s.cancel_at_period_end,
             s.stripe_customer_id,s.stripe_subscription_id
        FROM public.users u LEFT JOIN public.gptdoc_subscriptions s ON s.user_id=u.id
       ORDER BY u.created_at DESC
    `);
    res.json({ subscriptions: rows });
  });

  app.get('/admin/system', async (_req, res) => {
    const [{ rows: jobs }, { rows: webhooks }, { rows: failures }] = await Promise.all([
      adminPool.query(`SELECT job,started_at,finished_at,outcome,(error IS NOT NULL) AS has_error FROM public.scheduled_job_runs ORDER BY started_at DESC LIMIT 25`),
      adminPool.query(`SELECT event_id,event_type,status,received_at,processed_at,(last_error IS NOT NULL) AS has_error FROM public.stripe_webhook_events ORDER BY received_at DESC LIMIT 25`),
      adminPool.query(`SELECT i.id,i.display_name,p.name AS organization_name,i.mode,i.status,
                              i.last_failure_at,i.last_failure_category,
                              i.last_connection_test_at,i.last_connection_test_status,
                              i.last_connection_test_error_category,
                              EXISTS (SELECT 1 FROM public.oscar_provider_connections c
                                       WHERE c.integration_id=i.id AND c.status='requires_reauth') AS requires_reauth
                         FROM public.oscar_integrations i JOIN public.practices p ON p.id=i.practice_id
                        WHERE i.status='degraded'
                           OR i.last_connection_test_status='failed'
                           OR EXISTS (
                             SELECT 1 FROM public.oscar_provider_connections c
                              WHERE c.integration_id=i.id AND c.status='requires_reauth'
                           )
                        ORDER BY GREATEST(i.last_failure_at,i.last_connection_test_at) DESC NULLS LAST LIMIT 25`),
    ]);
    res.json({ database: 'reachable', jobs, stripeWebhooks: webhooks, oscarFailures: failures });
  });

  app.get('/admin/audit', async (req, res) => {
    const eventType = queryText(req, 'eventType').slice(0, 100);
    const { rows } = await adminPool.query(
      `SELECT a.id,a.event_type,a.target_type,a.target_id,a.practice_id,a.outcome,a.detail,a.created_at,
              u.email AS actor_email,p.name AS organization_name
         FROM public.platform_audit_events a
         LEFT JOIN public.users u ON u.id=a.actor_user_id
         LEFT JOIN public.practices p ON p.id=a.practice_id
        WHERE ($1='' OR a.event_type=$1)
        ORDER BY a.created_at DESC LIMIT 200`,
      [eventType],
    );
    res.json({ events: rows });
  });
}

function queryText(req: Request, key: string): string {
  const value = req.query[key];
  return typeof value === 'string' ? value.trim() : '';
}

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}
