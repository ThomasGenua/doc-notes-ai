import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { ReminderProvider } from './reminder-provider.js';

/**
 * /clinical/send-reminder used to mark a reminder 'sent' and return
 * `success: true` without dispatching anything — a "Simulated send". This
 * suite proves that is gone: a reminder is marked 'sent' only after a provider
 * accepts the message, and with no provider (or a refused send) it is marked
 * 'failed' and the caller gets an honest non-success.
 *
 * Requires a database, gated like the fax/disclosure suites.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('appointment reminder send is honest', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let token = '';
  let physicianId = '';
  let db: typeof import('../db.js');
  let routes: typeof import('./reminders.js');

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    routes = await import('./reminders.js');
    const { issueAccessToken } = await import('../auth/tokens.js');

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    physicianId = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
        [physicianId, `rem-${physicianId}@test.local`],
      );
      await tx.query(
        `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status)
         VALUES ($1, 'pro_monthly', 'active') ON CONFLICT (user_id) DO NOTHING`,
        [physicianId],
      );
    });
    token = await issueAccessToken({ userId: physicianId, email: `rem-${physicianId}@test.local` });
  });

  after(async () => {
    routes?.setReminderProviderForTests(undefined);
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool?.end();
  });

  afterEach(() => {
    // Every test says which wire it wants; none inherits the last one's.
    routes.setReminderProviderForTests(undefined);
  });

  async function insertReminder(over: { email?: string | null; channel?: string } = {}): Promise<string> {
    const id = randomUUID();
    await db.withoutActor((tx) =>
      tx.query(
        `INSERT INTO public.appointment_reminders
            (id, physician_id, patient_name, patient_email, channel, scheduled_for)
         VALUES ($1, $2, 'Test Patient', $3, $4, now() + interval '1 day')`,
        [id, physicianId, over.email ?? 'test@example.com', over.channel ?? 'email'],
      ),
    );
    return id;
  }

  async function reminderRow(id: string): Promise<{ status: string; sent_at: string | null; error_message: string | null }> {
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ status: string; sent_at: string | null; error_message: string | null }>(
        `SELECT status, sent_at, error_message FROM public.appointment_reminders WHERE id = $1`,
        [id],
      );
      return rows[0]!;
    });
  }

  const send = (reminderId: string) =>
    fetch(`${baseUrl}/clinical/send-reminder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ reminderId }),
    });

  it('marks failed and answers 503 when no provider is configured — never sent', async () => {
    routes.setReminderProviderForTests(() => null);
    const id = await insertReminder();

    const res = await send(id);
    assert.equal(res.status, 503);
    const body = (await res.json()) as { success: boolean; error: string };
    assert.equal(body.success, false);
    assert.match(body.error, /not sent/);

    const row = await reminderRow(id);
    assert.equal(row.status, 'failed');
    assert.equal(row.sent_at, null);
    assert.match(row.error_message ?? '', /not configured/i);
  });

  it('marks sent only after a provider accepts the message', async () => {
    const wire: ReminderProvider = {
      name: 'test-wire',
      send: async () => ({ ok: true, providerJobId: 'job-1' }),
    };
    routes.setReminderProviderForTests((channel) => (channel === 'email' ? wire : null));
    const id = await insertReminder();

    const res = await send(id);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { success: boolean };
    assert.equal(body.success, true);

    const row = await reminderRow(id);
    assert.equal(row.status, 'sent');
    assert.ok(row.sent_at);
  });

  it('marks failed and answers 502 when the provider refuses the send', async () => {
    const wire: ReminderProvider = {
      name: 'test-wire',
      send: async () => ({ ok: false, error: 'provider refused' }),
    };
    routes.setReminderProviderForTests(() => wire);
    const id = await insertReminder();

    const res = await send(id);
    assert.equal(res.status, 502);
    const body = (await res.json()) as { success: boolean };
    assert.equal(body.success, false);

    const row = await reminderRow(id);
    assert.equal(row.status, 'failed');
    assert.equal(row.sent_at, null);
    assert.equal(row.error_message, 'provider refused');
  });

  it('does not call the wire and marks failed when the reminder has no contact address', async () => {
    const wire: ReminderProvider = {
      name: 'test-wire',
      send: async () => {
        throw new Error('must not be called');
      },
    };
    routes.setReminderProviderForTests(() => wire);
    const id = await insertReminder({ email: null });

    const res = await send(id);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { success: boolean };
    assert.equal(body.success, false);

    const row = await reminderRow(id);
    assert.equal(row.status, 'failed');
    assert.equal(row.error_message, 'No contact information available');
  });

  it('404s a reminder that does not exist', async () => {
    const res = await send(randomUUID());
    assert.equal(res.status, 404);
  });

  it('refuses the unauthenticated', async () => {
    const res = await fetch(`${baseUrl}/clinical/send-reminder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reminderId: randomUUID() }),
    });
    assert.equal(res.status, 401);
  });
});

describe('reminder settings persist server-side', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let token = '';
  let physicianId = '';
  let db: typeof import('../db.js');

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    const { issueAccessToken } = await import('../auth/tokens.js');

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    physicianId = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
        [physicianId, `rem-set-${physicianId}@test.local`],
      );
    });
    token = await issueAccessToken({ userId: physicianId, email: `rem-set-${physicianId}@test.local` });
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool?.end();
  });

  const settings = {
    enabled: true,
    sms_enabled: false,
    email_enabled: true,
    timing: ['24h', '2h'],
    sms_template: 'Hi {patient_name}',
    email_subject: 'Reminder - {date}',
    email_template: 'Dear {patient_name}',
  };

  it('round-trips settings through the account, not the browser', async () => {
    // Starts empty.
    const empty = await fetch(`${baseUrl}/clinical/reminder-settings`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(empty.status, 200);
    assert.equal(await empty.json(), null);

    const saved = await fetch(`${baseUrl}/clinical/reminder-settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(settings),
    });
    assert.equal(saved.status, 200);
    const savedBody = (await saved.json()) as Record<string, unknown>;
    assert.equal(savedBody.enabled, true);
    assert.equal(savedBody.sms_enabled, false);

    // A second read (as a future reminder job would) sees the same values.
    const read = await fetch(`${baseUrl}/clinical/reminder-settings`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const readBody = (await read.json()) as Record<string, unknown>;
    assert.deepEqual(readBody.timing, ['24h', '2h']);
    assert.equal(readBody.sms_template, 'Hi {patient_name}');
  });

  it('rejects a timing value it does not know', async () => {
    const res = await fetch(`${baseUrl}/clinical/reminder-settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...settings, timing: ['24h', 'nonsense'] }),
    });
    assert.equal(res.status, 400);
  });

  it('refuses the unauthenticated', async () => {
    const res = await fetch(`${baseUrl}/clinical/reminder-settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    assert.equal(res.status, 401);
  });
});
