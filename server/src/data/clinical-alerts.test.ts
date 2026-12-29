import { after, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

describe('clinical alerts HTTP regression', { skip: !process.env.DATABASE_URL }, () => {
  const owner = randomUUID(), other = randomUUID(), alertId = randomUUID();
  let db: typeof import('../db.js'), server: Server, url: string, token: string;
  before(async () => {
    db = await import('../db.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    await db.withoutActor(async tx => {
      await tx.query("INSERT INTO public.users (id,email,email_confirmed_at) VALUES ($1,$2,now()),($3,$4,now())",
        [owner, owner + '@audit.test', other, other + '@audit.test']);
      await tx.query("INSERT INTO public.gptdoc_subscriptions (user_id,plan_key,status) VALUES ($1,'pro_monthly','active')", [owner]);
      await tx.query("INSERT INTO public.clinical_alerts (id,physician_id,alert_type,title) VALUES ($1,$2,'system','Synthetic reminder'),($3,$4,'system','Other clinician')",
        [alertId, owner, randomUUID(), other]);
    });
    token = await issueAccessToken({ userId: owner, email: owner + '@audit.test' });
    const { buildApp } = await import('../app.js');
    server = createServer(buildApp());
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    url = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  });
  after(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    if (!db) return;
    await db.withoutActor(async tx => {
      await tx.query('DELETE FROM public.clinical_alerts WHERE physician_id = ANY($1::uuid[])', [[owner, other]]);
      await tx.query('DELETE FROM public.gptdoc_subscriptions WHERE user_id=$1', [owner]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[owner, other]]);
    });
    await db.pool.end(); if (db.adminPool !== db.pool) await db.adminPool.end();
  });
  it('loads the exact bell and notification-center projections with RLS enabled', async () => {
    for (const select of ['id, title, description, created_at, is_dismissed', 'id, title, description, severity, created_at, is_dismissed']) {
      const query = new URLSearchParams({ select, physician_id: 'eq.' + owner, is_dismissed: 'eq.false', order: 'created_at.desc', limit: '3' });
      const result = await fetch(url + '/data/clinical_alerts?' + query, { headers: { Authorization: 'Bearer ' + token } });
      assert.equal(result.status, 200, await result.clone().text());
      const rows = await result.json() as Array<{ id: string }>;
      assert.deepEqual(rows.map(row => row.id), [alertId]);
    }
  });
  it('does not let generic writes manufacture reminder delivery or override its destination', async () => {
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    for (const method of ['POST', 'PATCH']) {
      const result = await fetch(url + '/data/appointment_reminders?id=eq.' + randomUUID(), {
        method,
        headers,
        body: JSON.stringify({ physician_id: owner, status: 'sent', sent_at: new Date().toISOString() }),
      });
      assert.equal(result.status, 403);
    }
    const invalid = await fetch(url + '/clinical/send-reminder', {
      method: 'POST',
      headers,
      body: JSON.stringify({ reminderId: randomUUID(), to: 'invalid@example.test' }),
    });
    assert.equal(invalid.status, 400);
  });
  it('does not expose another clinician’s alerts', async () => {
    const result = await fetch(url + '/data/clinical_alerts?physician_id=eq.' + other, { headers: { Authorization: 'Bearer ' + token } });
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), []);
  });
  it('degrades a schema-drift query to an empty list instead of a 500', async () => {
    const query = new URLSearchParams({ select: 'id, title, message', physician_id: 'eq.' + owner });
    const result = await fetch(url + '/data/clinical_alerts?' + query, { headers: { Authorization: 'Bearer ' + token } });
    assert.equal(result.status, 200, await result.clone().text());
    assert.equal(result.headers.get('x-gptdoc-degraded'), 'clinical_alerts');
    assert.deepEqual(await result.json(), []);
  });
  it('keeps the refresh cookie on a temporary database outage but clears an invalid token', async () => {
    const failing = mock.method(db.adminPool, 'connect', async () => { throw new Error('Synthetic database outage'); });
    try {
      const result = await fetch(url + '/auth/refresh', { method: 'POST', headers: { Cookie: 'gptdoc_rt=synthetic-invalid-token' } });
      assert.equal(result.status, 500);
      assert.equal(result.headers.get('set-cookie'), null);
    } finally { failing.mock.restore(); }
    const invalid = await fetch(url + '/auth/refresh', { method: 'POST', headers: { Cookie: 'gptdoc_rt=synthetic-invalid-token' } });
    assert.equal(invalid.status, 401);
    assert.match(invalid.headers.get('set-cookie') ?? '', /gptdoc_rt=;/);
  });
});
