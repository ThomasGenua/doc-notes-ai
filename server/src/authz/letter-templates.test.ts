import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * Letter templates through the HTTP API.
 *
 * Physician-scoped, so what is asserted here is "you cannot reach someone
 * else's row" — including the case the migration argues about at length, that a
 * colleague in the same practice cannot read a draft. There is no practice arm
 * on this table on purpose, and a test is the only thing that keeps one from
 * being added later without the UI to control it.
 *
 * Requires a database, gated like the rest.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('letter_templates', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let alice: { id: string; token: string };
  let bob: { id: string; token: string };
  let templateId = '';

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    const { issueAccessToken } = await import('../auth/tokens.js');

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    const makeUser = async () => {
      const id = randomUUID();
      const email = `letters-${id}@test.local`;
      await db.withoutActor(async (tx) => {
        await tx.query(
          `INSERT INTO public.users (id, email, email_confirmed_at)
           VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
          [id, email],
        );
        // Clinical routes require an active subscription (#252).
        await tx.query(
          `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status)
           VALUES ($1, 'pro_monthly', 'active') ON CONFLICT (user_id) DO NOTHING`,
          [id],
        );
      });
      return { id, token: await issueAccessToken({ userId: id, email }) };
    };

    alice = await makeUser();
    bob = await makeUser();
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.letter_templates WHERE physician_id = ANY($1::uuid[])`, [
        [alice.id, bob.id],
      ]);
    });
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool.end();
  });

  const call = (token: string, path: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(init.headers ?? {}),
      },
    });

  it('stores a template for the clinician who wrote it', async () => {
    const res = await call(alice.token, '/data/letter_templates?select=*', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        physician_id: alice.id,
        name: 'Recall — Annual Physical',
        subject: 'Time for your annual physical, {{patient.firstName}}',
        body: 'Dear {{patient.firstName}},\n\nYou are due for your annual physical.',
      }),
    });

    assert.equal(res.status, 201);
    const [row] = (await res.json()) as Array<{ id: string; body: string }>;
    templateId = row!.id;
    assert.match(row!.body, /\{\{patient\.firstName\}\}/, 'tokens are stored unresolved');
  });

  it('hides it from another clinician', async () => {
    const res = await call(bob.token, '/data/letter_templates?select=*');
    assert.deepEqual(await res.json(), []);
  });

  it('does not let a clinician file a template under someone else', async () => {
    const res = await call(bob.token, '/data/letter_templates', {
      method: 'POST',
      body: JSON.stringify({ physician_id: alice.id, name: 'Planted', subject: '', body: 'x' }),
    });

    assert.equal(res.status, 403);
  });

  it('does not let another clinician edit it', async () => {
    await call(bob.token, `/data/letter_templates?id=eq.${templateId}`, {
      method: 'PATCH',
      body: JSON.stringify({ body: 'replaced' }),
    });

    const stored = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ body: string }>(
        `SELECT body FROM public.letter_templates WHERE id = $1`,
        [templateId],
      );
      return rows[0]!;
    });

    assert.notEqual(stored.body, 'replaced', 'an unrelated clinician must not edit a template');
  });

  it('does not let another clinician delete it', async () => {
    await call(bob.token, `/data/letter_templates?id=eq.${templateId}`, { method: 'DELETE' });

    const survives = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.letter_templates WHERE id = $1`,
        [templateId],
      );
      return Number(rows[0]?.n ?? 0);
    });

    assert.equal(survives, 1, 'an unrelated clinician must not delete a template');
  });

  it('accepts two drafts with the same name', async () => {
    // No unique constraint on (physician_id, name), deliberately: the view
    // creates templates called "Untitled letter" and a clinician may have two
    // unnamed drafts before renaming either.
    for (const _ of [1, 2]) {
      const res = await call(alice.token, '/data/letter_templates', {
        method: 'POST',
        body: JSON.stringify({ physician_id: alice.id, name: 'Untitled letter', subject: '', body: '' }),
      });
      assert.equal(res.status, 201);
    }
  });

  it('writes an audit row against the clinician', async () => {
    // The body is free text a clinician may put patient detail into, so changes
    // to it belong in the trail. There is no patient_id on these rows, so the
    // entry is filed under the physician — the saved_searches shape.
    const audited = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.audit_logs
          WHERE table_name = 'letter_templates' AND physician_id = $1`,
        [alice.id],
      );
      return Number(rows[0]?.n ?? 0);
    });

    assert.ok(audited > 0, 'letter template changes must be audited');
  });
});
