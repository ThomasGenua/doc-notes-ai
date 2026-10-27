import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * Cross-tenant isolation and cross-tenant sharing, through the HTTP API.
 *
 * Both halves matter and they pull against each other. Every other test here
 * proves a physician cannot reach another physician's rows; this table needs
 * the opposite as well, because a fridge is shared and a per-clinician view of
 * one means no number on the screen describes the actual stock.
 *
 * Exercised end to end rather than as SQL because the property depends on three
 * layers agreeing: the RLS policies in
 * 20260812030000_vaccine-lots-practice-scope.sql, the authz registry in
 * policies.ts, and the data route that joins them. A test at any single layer
 * would pass while the combination leaked.
 *
 * Requires a database, gated the same way as the disclosure tests.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('vaccine_lots practice scope', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');

  /** Receives the stock. */
  let alice: { id: string; token: string };
  /** Same practice as alice — must see and be able to draw from the same fridge. */
  let bob: { id: string; token: string };
  /** A different practice — must see nothing. */
  let mallory: { id: string; token: string };

  let practiceId = '';
  let otherPracticeId = '';
  let lotId = '';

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
      const email = `scope-${id}@test.local`;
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
    mallory = await makeUser();

    practiceId = randomUUID();
    otherPracticeId = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.practices (id, name) VALUES ($1, 'Shared Clinic'), ($2, 'Other Clinic')`,
        [practiceId, otherPracticeId],
      );
      // 'provider' rather than 'physician': practice_members_role_check accepts
      // owner/admin/provider/staff, which is worth knowing before writing a
      // fixture against it.
      await tx.query(
        `INSERT INTO public.practice_members (practice_id, user_id, role, is_active)
         VALUES ($1,$2,'provider',true), ($1,$3,'provider',true), ($4,$5,'provider',true)`,
        [practiceId, alice.id, bob.id, otherPracticeId, mallory.id],
      );
    });
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.vaccine_lots WHERE physician_id = ANY($1)`, [
        [alice.id, bob.id, mallory.id],
      ]);
      await tx.query(`DELETE FROM public.practice_members WHERE practice_id = ANY($1)`, [
        [practiceId, otherPracticeId],
      ]);
      await tx.query(`DELETE FROM public.practices WHERE id = ANY($1)`, [
        [practiceId, otherPracticeId],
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

  const quantityOf = async (id: string): Promise<number | undefined> =>
    db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ quantity_on_hand: number }>(
        `SELECT quantity_on_hand FROM public.vaccine_lots WHERE id = $1`,
        [id],
      );
      return rows[0]?.quantity_on_hand;
    });

  it('accepts stock received by a practice member', async () => {
    const res = await call(alice.token, '/data/vaccine_lots?select=*', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        physician_id: alice.id,
        practice_id: practiceId,
        vaccine: 'Influenza (Fluzone HD)',
        manufacturer: 'Sanofi',
        lot_number: 'SHARED1',
        expiry_date: '2026-09-01',
        quantity_on_hand: 10,
        initial_quantity: 10,
      }),
    });

    assert.equal(res.status, 201);
    const [row] = (await res.json()) as Array<{ id: string }>;
    lotId = row!.id;
  });

  it('shows the stock to a colleague in the same practice', async () => {
    // The half that physician-scoping got wrong. Without this, two clinicians
    // drawing from one fridge each hold a private count and neither number
    // describes the shelf.
    const res = await call(bob.token, '/data/vaccine_lots?select=*');
    const rows = (await res.json()) as unknown[];

    assert.equal(res.status, 200);
    assert.equal(rows.length, 1, 'a practice member should see the practice fridge');
  });

  it('hides it from a clinician in another practice', async () => {
    const res = await call(mallory.token, '/data/vaccine_lots?select=*');
    assert.deepEqual(await res.json(), []);
  });

  it('lets a colleague draw a dose', async () => {
    const res = await call(bob.token, `/data/vaccine_lots?id=eq.${lotId}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity_on_hand: 9 }),
    });

    assert.equal(res.status, 200);
    assert.equal(await quantityOf(lotId), 9);
  });

  it('does not let another practice change the stock', async () => {
    // The response is a 200 over zero matched rows rather than a 403 — the
    // policy filters the row out before the update sees it. What is asserted
    // is the quantity, because that is the property that matters; a status
    // code alone would not distinguish "refused" from "applied".
    await call(mallory.token, `/data/vaccine_lots?id=eq.${lotId}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity_on_hand: 0 }),
    });

    assert.equal(await quantityOf(lotId), 9, 'stock must be untouched by another practice');
  });

  it('does not let a member attribute a receipt to a colleague', async () => {
    const res = await call(bob.token, '/data/vaccine_lots', {
      method: 'POST',
      body: JSON.stringify({
        physician_id: alice.id,
        practice_id: practiceId,
        vaccine: 'Tdap (Adacel)',
        lot_number: 'SPOOF1',
        expiry_date: '2026-10-01',
        quantity_on_hand: 5,
        initial_quantity: 5,
      }),
    });

    assert.equal(res.status, 403);
  });

  it('refuses a duplicate lot, so a repeated import cannot double the stock', async () => {
    const res = await call(alice.token, '/data/vaccine_lots', {
      method: 'POST',
      body: JSON.stringify({
        physician_id: alice.id,
        practice_id: practiceId,
        vaccine: 'Influenza (Fluzone HD)',
        lot_number: 'SHARED1',
        expiry_date: '2026-09-01',
        quantity_on_hand: 10,
        initial_quantity: 10,
      }),
    });

    assert.equal(res.status, 409);
  });
});
