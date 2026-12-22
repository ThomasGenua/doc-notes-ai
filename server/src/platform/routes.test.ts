import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

/**
 * Exercises the platform boundary through the real HTTP stack and migrated
 * database. The Superadmin fixture is elevated directly in test setup; no
 * production privilege-bootstrap path is created or exercised here.
 */
const HAS_ADMIN_DB = Boolean(
  process.env.DATABASE_URL
  && process.env.JWT_SIGNING_KEY
  && process.env.OSCAR_CREDENTIAL_ENCRYPTION_KEY,
);

describe('platform Superadmin routes', { skip: !HAS_ADMIN_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let superadmin: { id: string; email: string; token: string };
  let doctor: { id: string; email: string; token: string };
  const practiceId = randomUUID();
  const integrationId = randomUUID();
  const clientKey = `admin-test-key-${randomUUID()}`;
  const clientSecret = `admin-test-secret-${randomUUID()}`;

  before(async () => {
    process.env.NODE_ENV = 'test';
    // Exercise the shipped default even when the OSCAR suite runs in the same
    // command. Node isolates test files, and config is read on first import.
    delete process.env.OSCAR_TEST_MODE_ENABLED;
    process.env.OSCAR_LIVE_MODE_ENABLED = 'false';
    process.env.TOTP_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    db = await import('../db.js');
    const { encryptOscarCredential } = await import('../oscar/credentials.js');
    const { recordPlatformAudit } = await import('./audit.js');

    const makeUser = async (label: string, role: 'doctor' | 'superadmin') => {
      const id = randomUUID();
      const email = `platform-${label}-${id}@test.local`;
      await db.withoutActor((tx) => tx.query(
        `INSERT INTO public.users
           (id,email,email_confirmed_at,is_active,platform_role,user_metadata)
         VALUES ($1,$2,now(),true,$3,$4::jsonb)`,
        [id, email, role, JSON.stringify({ full_name: label === 'admin' ? 'Test Administrator' : 'Test Doctor' })],
      ));
      return { id, email, token: await issueAccessToken({ userId: id, email }) };
    };

    superadmin = await makeUser('admin', 'superadmin');
    doctor = await makeUser('doctor', 'doctor');

    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.practices (id,name,country,subdivision,created_by)
         VALUES ($1,'Platform Route Test Clinic','CA','ON',$2)`,
        [practiceId, doctor.id],
      );
      await tx.query(
        `INSERT INTO public.practice_members (practice_id,user_id,role,is_active)
         VALUES ($1,$2,'owner',true)`,
        [practiceId, doctor.id],
      );
      await tx.query(
        `INSERT INTO public.gptdoc_subscriptions
           (user_id,plan_key,status,stripe_customer_id,stripe_subscription_id)
         VALUES ($1,'pro_monthly','active',$2,$3)`,
        [doctor.id, `cus_test_${doctor.id}`, `sub_test_${doctor.id}`],
      );
    });
    await db.adminPool.query(
      `INSERT INTO public.oscar_integrations
         (id,practice_id,display_name,base_url,time_zone,mode,status,adapter_profile,
          client_key_ciphertext,client_secret_ciphertext,api_version,configured_by,capabilities)
       VALUES ($1,$2,'Existing Test OSCAR','https://example.invalid/kaiemr','America/Toronto',
               'live','ready','unverified',$3,$4,'test-only',$5,
               '{"oauth":"unverified","provider":"unverified","schedule":"unverified",
                 "patient_exact":"unverified","patient_search":"unverified",
                 "note_writeback":"unverified","record_ux":"unverified"}'::jsonb)`,
      [
        integrationId,
        practiceId,
        encryptOscarCredential(clientKey, `integration:${integrationId}:client-key`),
        encryptOscarCredential(clientSecret, `integration:${integrationId}:client-secret`),
        superadmin.id,
      ],
    );
    await recordPlatformAudit({
      actorUserId: superadmin.id,
      eventType: 'OSCAR_CONNECTION_CREATED',
      targetType: 'oscar_integration',
      targetId: integrationId,
      practiceId,
      outcome: 'success',
      detail: { mode: 'live', displayName: 'Existing Test OSCAR' },
    });

    // The console itself is part of the app. What is added here are the routes
    // that are written but not switched on: roles, organizations, OSCAR.
    const { preparedPlatformAdminRoutes } = await import('./routes.js');
    api = createServer(buildApp({ testOnlyRoutes: preparedPlatformAdminRoutes }));
    await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge','on',true)`);
      await tx.query(
        `DELETE FROM public.platform_audit_events
          WHERE actor_user_id = ANY($1) OR target_id = ANY($1) OR practice_id=$2`,
        [[superadmin?.id, doctor?.id].filter(Boolean), practiceId],
      );
      await tx.query(`DELETE FROM public.oscar_integrations WHERE id=$1`, [integrationId]);
      await tx.query(`DELETE FROM public.practice_members WHERE practice_id=$1`, [practiceId]);
      await tx.query(`DELETE FROM public.practices WHERE id=$1`, [practiceId]);
      await tx.query(
        `DELETE FROM public.users WHERE id = ANY($1)`,
        [[superadmin?.id, doctor?.id].filter(Boolean)],
      );
    });
    if (api) await new Promise<void>((resolve) => api.close(() => resolve()));
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  const call = (path: string, token?: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.headers ?? {}),
      },
    });

  it('keeps the prepared administrator routes and OSCAR unmounted in the default app', async () => {
    const { buildApp } = await import('../app.js');
    const defaultApi = createServer(buildApp());
    await new Promise<void>(resolve => defaultApi.listen(0, '127.0.0.1', resolve));
    try {
      const origin = `http://127.0.0.1:${(defaultApi.address() as { port: number }).port}`;
      const asAdmin = (path: string, method = 'GET') => fetch(`${origin}${path}`, {
        method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superadmin.token}` }, ...(method === 'GET' ? {} : { body: '{}' }),
      });
      // The console is there, behind its guard.
      assert.equal((await fetch(`${origin}/admin/session`)).status, 401);
      assert.equal((await asAdmin('/admin/session')).status, 200);
      // What is not switched on does not exist, even for an administrator.
      assert.equal((await asAdmin('/admin/organizations')).status, 404);
      assert.equal((await asAdmin('/admin/organizations/clear', 'POST')).status, 404);
      assert.equal((await asAdmin('/admin/integrations')).status, 404);
      assert.equal((await asAdmin('/admin/admins', 'POST')).status, 404);
      assert.equal((await asAdmin(`/admin/users/${doctor.id}/role`, 'PATCH')).status, 404);
      assert.equal((await fetch(`${origin}/oscar/integrations`)).status, 404);
    } finally { await new Promise<void>(resolve => defaultApi.close(() => resolve())); }
  });

  it('reauthenticates administrator password changes, enforces 2FA, and rotates the session', async () => {
    const { hashPassword, verifyPassword } = await import('../auth/password.js');
    const { encryptSecret } = await import('../auth/secretBox.js');
    const { login } = await import('../auth/service.js');
    const original = 'Original-admin-password-2026!';
    const replacement = 'Replacement-admin-password-2026!';
    const originalHash = await hashPassword(original);
    await db.adminPool.query('UPDATE public.users SET encrypted_password=$1 WHERE id=$2', [originalHash, superadmin.id]);
    const oldLogin = await login(superadmin.email, original, { ip: '127.0.0.1' });
    assert.equal(oldLogin.requiresTwoFactor, false);
    if (oldLogin.requiresTwoFactor) throw new Error('unexpected 2FA before enrollment');
    await db.adminPool.query(
      `INSERT INTO public.profiles (user_id,two_factor_enabled,two_factor_secret,backup_codes)
       VALUES ($1,true,$2,ARRAY['ABCD-1234'])
       ON CONFLICT (user_id) DO UPDATE SET two_factor_enabled=true,two_factor_secret=$2,backup_codes=ARRAY['ABCD-1234']`,
      [superadmin.id, encryptSecret('JBSWY3DPEHPK3PXP')],
    );
    const change = (currentPassword: string, code?: string) => call('/admin/me/password', superadmin.token, {
      method: 'POST', body: JSON.stringify({ currentPassword, newPassword: replacement, code }),
    });
    const wrong = await change('wrong-password', 'abcd1234');
    assert.equal(wrong.status, 403);
    assert.equal((await wrong.json() as { code: string }).code, 'invalid_current_password');
    const missing = await change(original);
    assert.equal(missing.status, 400);
    assert.equal((await missing.json() as { code: string }).code, 'code_required');
    const changed = await change(original, 'abcd1234');
    assert.equal(changed.status, 200);
    const body = await changed.json() as { changed: boolean; accessToken: string; refreshToken?: string };
    assert.equal(body.changed, true);
    assert.ok(body.accessToken);
    // The change ends the token it was made with; everything after uses the new one.
    superadmin.token = body.accessToken;
    assert.equal(body.refreshToken, undefined);
    const cookie = changed.headers.get('set-cookie')!;
    assert.match(cookie, /gptdoc_rt=/);
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Path=\/auth/);
    assert.match(cookie, /SameSite=Lax/i);
    assert.equal((await call('/admin/session', body.accessToken)).status, 200);
    const refreshed = await call('/auth/refresh', undefined, { method: 'POST', headers: { Cookie: cookie.split(';')[0]! } });
    assert.equal(refreshed.status, 200);
    const oldRefresh = await call('/auth/refresh', undefined, { method: 'POST', headers: { Cookie: `gptdoc_rt=${oldLogin.session.refreshToken}` } });
    assert.equal(oldRefresh.status, 401);
    const { rows } = await db.adminPool.query('SELECT encrypted_password FROM public.users WHERE id=$1', [superadmin.id]);
    assert.equal(await verifyPassword(replacement, rows[0].encrypted_password), true);
    const codes = await db.adminPool.query('SELECT backup_codes FROM public.profiles WHERE user_id=$1', [superadmin.id]);
    assert.deepEqual(codes.rows[0].backup_codes, []);
    const attempts = await db.adminPool.query(`SELECT count(*)::int AS n FROM public.login_attempts WHERE user_id=$1 AND failure_reason='bad_current_password'`, [superadmin.id]);
    assert.equal(attempts.rows[0].n, 1);
    const audit = await db.adminPool.query(`SELECT detail FROM public.platform_audit_events WHERE actor_user_id=$1 AND event_type='ADMIN_PASSWORD_CHANGED'`, [superadmin.id]);
    assert.equal(audit.rowCount, 1);
    assert.deepEqual(audit.rows[0].detail, {});
    // The administrator endpoint shares the account-level failed-reauth limit,
    // rather than checking passwords in a separate, unlimited query path.
    for (let attempt = 0; attempt < 4; attempt++) {
      assert.equal((await change('wrong-password')).status, 403);
    }
    const blocked = await change(replacement);
    assert.equal(blocked.status, 429);
    const lockout = await blocked.json() as { code: string; retryAfterSeconds: number };
    assert.equal(lockout.code, 'too_many_attempts');
    assert.ok(lockout.retryAfterSeconds > 0);
    assert.equal(blocked.headers.get('retry-after'), String(lockout.retryAfterSeconds));
  });

  it('rejects unauthenticated callers and ordinary doctors at the server boundary', async () => {
    assert.equal((await call('/admin/dashboard')).status, 401);
    assert.equal((await call('/admin/dashboard', doctor.token)).status, 403);
    assert.equal((await call('/admin/session', doctor.token)).status, 403);

    const tokenParts = doctor.token.split('.');
    tokenParts[2] = `${tokenParts[2]?.startsWith('a') ? 'b' : 'a'}${tokenParts[2]?.slice(1) ?? ''}`;
    assert.equal((await call('/admin/session', tokenParts.join('.'))).status, 401);

    const deniedMutation = await call('/admin/integrations', doctor.token, {
      method: 'POST',
      body: JSON.stringify({
        practiceId,
        displayName: 'Must not be created',
        baseUrl: 'https://denied.invalid/oscar',
        mode: 'test',
      }),
    });
    assert.equal(deniedMutation.status, 403);
  });

  it('allows a database-authorized Superadmin to view real platform metadata', async () => {
    const session = await call('/admin/session', superadmin.token);
    assert.equal(session.status, 200);
    assert.deepEqual(await session.json(), { role: 'superadmin', userId: superadmin.id });

    const dashboard = await call('/admin/dashboard', superadmin.token);
    assert.equal(dashboard.status, 200);
    const dashboardBody = await dashboard.json() as { metrics: { total_users: number; pro_users: number } };
    assert.ok(dashboardBody.metrics.total_users >= 2);
    assert.ok(dashboardBody.metrics.pro_users >= 1);

    const users = await call(`/admin/users?search=${encodeURIComponent(doctor.email)}`, superadmin.token);
    assert.equal(users.status, 200);
    const userBody = await users.json() as { users: Array<{ id: string; organizations: string[] }> };
    assert.equal(userBody.users[0]?.id, doctor.id);
    assert.deepEqual(userBody.users[0]?.organizations, ['Platform Route Test Clinic']);

    const organizations = await call('/admin/organizations', superadmin.token);
    assert.equal(organizations.status, 200);
    const organizationBody = await organizations.json() as { organizations: Array<{ id: string; member_count: number }> };
    const organization = organizationBody.organizations.find((row) => row.id === practiceId);
    assert.equal(organization?.member_count, 1);

    const subscriptions = await call('/admin/subscriptions', superadmin.token);
    assert.equal(subscriptions.status, 200);
    const subscriptionBody = await subscriptions.json() as { subscriptions: Array<{ user_id: string; plan_key: string }> };
    assert.equal(subscriptionBody.subscriptions.find((row) => row.user_id === doctor.id)?.plan_key, 'pro_monthly');

    const system = await call('/admin/system', superadmin.token);
    assert.equal(system.status, 200);
    assert.equal((await system.json() as { database: string }).database, 'reachable');
  });

  it('refuses live OSCAR setup until vendor and sandbox qualification are approved', async () => {
    const created = await call('/admin/integrations', superadmin.token, {
      method: 'POST',
      body: JSON.stringify({
        practiceId,
        displayName: 'Platform Test OSCAR',
        baseUrl: 'https://example.invalid/kaiemr/',
        timeZone: 'America/Toronto',
        mode: 'live',
        apiVersion: 'test-only',
      }),
    });
    assert.equal(created.status, 403);
    assert.deepEqual(await created.json(), {
      error: 'Live OSCAR is disabled until an authorized clinic installation completes vendor and sandbox qualification.',
      code: 'live_mode_disabled',
    });
    const { rows } = await db.adminPool.query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM public.oscar_integrations
        WHERE practice_id=$1 AND display_name='Platform Test OSCAR'`,
      [practiceId],
    );
    assert.equal(rows[0]?.count, 0, 'disabled live setup must not create an installation');
  });

  it('keeps existing OSCAR client credentials encrypted and redacted from admin APIs', async () => {
    const listed = await call('/admin/integrations', superadmin.token);
    assert.equal(listed.status, 200);
    const listedText = await listed.text();
    assert.doesNotMatch(listedText, new RegExp(clientKey));
    assert.doesNotMatch(listedText, new RegExp(clientSecret));
    assert.doesNotMatch(listedText, /client_key|client_secret|access_token|ciphertext/i);
    const listedBody = JSON.parse(listedText) as {
      liveModeEnabled: boolean;
      integrations: Array<{
        id: string;
        time_zone: string;
        requires_reauth: boolean;
        successful_note_writes: number;
        failed_note_writes: number;
        unresolvedUnknown: number;
        oldestUnresolvedUnknownHours: number | null;
        capabilities: Record<string, string>;
      }>;
    };
    assert.equal(listedBody.liveModeEnabled, false);
    const integration = listedBody.integrations.find((row) => row.id === integrationId);
    assert.equal(integration?.time_zone, 'America/Toronto');
    assert.equal(integration?.requires_reauth, false);
    assert.equal(integration?.successful_note_writes, 0);
    assert.equal(integration?.failed_note_writes, 0);
    assert.equal(integration?.unresolvedUnknown, 0);
    assert.equal(integration?.oldestUnresolvedUnknownHours, null);
    assert.equal(integration?.capabilities.note_writeback, 'unverified');

    const { rows } = await db.adminPool.query<{
      client_key_ciphertext: string;
      client_secret_ciphertext: string;
    }>(
      `SELECT client_key_ciphertext,client_secret_ciphertext
         FROM public.oscar_integrations WHERE id=$1`,
      [integrationId],
    );
    assert.notEqual(rows[0]?.client_key_ciphertext, clientKey);
    assert.notEqual(rows[0]?.client_secret_ciphertext, clientSecret);
  });

  it('enforces safeguards while allowing audited role and account-state changes', async () => {
    const selfSuspend = await call(`/admin/users/${superadmin.id}/status`, superadmin.token, {
      method: 'PATCH',
      body: JSON.stringify({ active: false, reason: 'Self suspension test' }),
    });
    assert.equal(selfSuspend.status, 409);

    const selfDemote = await call(`/admin/users/${superadmin.id}/role`, superadmin.token, {
      method: 'PATCH',
      body: JSON.stringify({ role: 'doctor' }),
    });
    assert.equal(selfDemote.status, 409);

    const promote = await call(`/admin/users/${doctor.id}/role`, superadmin.token, {
      method: 'PATCH',
      body: JSON.stringify({ role: 'superadmin' }),
    });
    assert.equal(promote.status, 200);
    assert.equal((await call('/admin/session', doctor.token)).status, 200);

    const demote = await call(`/admin/users/${doctor.id}/role`, superadmin.token, {
      method: 'PATCH',
      body: JSON.stringify({ role: 'doctor' }),
    });
    assert.equal(demote.status, 200);
    assert.equal((await call('/admin/session', doctor.token)).status, 403);

    const suspend = await call(`/admin/users/${doctor.id}/status`, superadmin.token, {
      method: 'PATCH',
      body: JSON.stringify({ active: false, reason: 'Account security review' }),
    });
    assert.equal(suspend.status, 200);
    assert.equal((await call('/admin/session', doctor.token)).status, 403);

    const restore = await call(`/admin/users/${doctor.id}/status`, superadmin.token, {
      method: 'PATCH',
      body: JSON.stringify({ active: true, reason: 'Account security review completed' }),
    });
    assert.equal(restore.status, 200);

    const audit = await call('/admin/audit', superadmin.token);
    assert.equal(audit.status, 200);
    const auditText = await audit.text();
    assert.match(auditText, /USER_ROLE_CHANGED/);
    assert.match(auditText, /ACCOUNT_SUSPENDED/);
    assert.match(auditText, /ACCOUNT_REACTIVATED/);
    assert.match(auditText, /OSCAR_CONNECTION_CREATED/);
    assert.doesNotMatch(auditText, new RegExp(clientSecret));
  });
});
