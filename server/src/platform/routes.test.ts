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
  let integrationId = '';
  const clientKey = `admin-test-key-${randomUUID()}`;
  const clientSecret = `admin-test-secret-${randomUUID()}`;

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    db = await import('../db.js');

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

    api = createServer(buildApp());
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
      if (integrationId) {
        await tx.query(`DELETE FROM public.oscar_integrations WHERE id=$1`, [integrationId]);
      }
      await tx.query(`DELETE FROM public.practice_members WHERE practice_id=$1`, [practiceId]);
      await tx.query(`DELETE FROM public.practices WHERE id=$1`, [practiceId]);
      await tx.query(
        `DELETE FROM public.users WHERE id = ANY($1)`,
        [[superadmin?.id, doctor?.id].filter(Boolean)],
      );
    });
    await new Promise<void>((resolve) => api?.close(() => resolve()));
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
    const dashboardBody = await dashboard.json() as { metrics: { total_users: number; pro_users: number; active_subscriptions: number; trialing_subscriptions: number; unsubscribed_users: number } };
    assert.ok(dashboardBody.metrics.total_users >= 2);
    assert.ok(dashboardBody.metrics.pro_users >= 1);
    await db.adminPool.query("UPDATE public.gptdoc_subscriptions SET status='trialing' WHERE user_id=$1", [doctor.id]);
    try {
      const trialMetrics = (await (await call('/admin/dashboard', superadmin.token)).json() as typeof dashboardBody).metrics;
      assert.equal(trialMetrics.trialing_subscriptions, dashboardBody.metrics.trialing_subscriptions + 1);
      assert.equal(trialMetrics.active_subscriptions, dashboardBody.metrics.active_subscriptions - 1);
      assert.equal(trialMetrics.unsubscribed_users, dashboardBody.metrics.unsubscribed_users);
    } finally {
      await db.adminPool.query("UPDATE public.gptdoc_subscriptions SET status='active' WHERE user_id=$1", [doctor.id]);
    }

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

  it('stores live OSCAR credentials encrypted and never returns secrets from admin APIs', async () => {
    const created = await call('/admin/integrations', superadmin.token, {
      method: 'POST',
      body: JSON.stringify({
        practiceId,
        displayName: 'Platform Test OSCAR',
        baseUrl: 'https://example.invalid/kaiemr/',
        timeZone: 'America/Toronto',
        mode: 'live',
        clientKey,
        clientSecret,
        apiVersion: 'test-only',
      }),
    });
    assert.equal(created.status, 201);
    const createdText = await created.text();
    assert.doesNotMatch(createdText, new RegExp(clientKey));
    assert.doesNotMatch(createdText, new RegExp(clientSecret));
    assert.doesNotMatch(createdText, /ciphertext/i);
    integrationId = (JSON.parse(createdText) as { id: string }).id;

    const listed = await call('/admin/integrations', superadmin.token);
    assert.equal(listed.status, 200);
    const listedText = await listed.text();
    assert.doesNotMatch(listedText, new RegExp(clientKey));
    assert.doesNotMatch(listedText, new RegExp(clientSecret));
    assert.doesNotMatch(listedText, /client_key|client_secret|access_token|ciphertext/i);
    const listedIntegration = (JSON.parse(listedText) as {
      integrations: Array<{
        id: string;
        time_zone: string;
        requires_reauth: boolean;
        successful_note_writes: number;
        failed_note_writes: number;
        capabilities: Record<string, string>;
      }>;
    }).integrations.find((row) => row.id === integrationId);
    assert.equal(listedIntegration?.time_zone, 'America/Toronto');
    assert.equal(listedIntegration?.requires_reauth, false);
    assert.equal(listedIntegration?.successful_note_writes, 0);
    assert.equal(listedIntegration?.failed_note_writes, 0);
    assert.equal(listedIntegration?.capabilities.note_writeback, 'unverified');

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
