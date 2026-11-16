import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * Creating a practice, through the HTTP API, with RLS enforced.
 *
 * This exists because it did not work — at all, on any deployment running
 * ENFORCE_DATABASE_RLS=true, which is the documented production setup and the
 * only one where RLS is a real control.
 *
 * The API writes every row as `INSERT ... RETURNING`, because the client calls
 * `.insert(...).select()`. PostgreSQL applies SELECT policies to rows produced
 * by RETURNING. Both tables involved had a SELECT policy that answered "may
 * you see this row" by querying the very table being written:
 *
 *   practices          "are you in practice_members for this practice"
 *   practice_members   "are you in practice_members for this practice"
 *
 * Neither can be true for the row that is being created, so both inserts were
 * refused with "new row violates row-level security policy". The practice
 * insert failed outright; once that was fixed the membership insert failed and
 * the UI only logged it, leaving a practice with no members that nobody could
 * administer.
 *
 * Nothing caught it because no test created a practice and the E2E suite never
 * visits the screen. So the assertions below are deliberately end-to-end
 * through the real route rather than against a policy expression: what matters
 * is that the HTTP call a clinician's browser makes actually succeeds.
 *
 * The general rule this encodes, which will recur: a SELECT policy that
 * queries its own table makes that table un-insertable through this API. Any
 * such policy needs a branch decidable from the candidate row alone —
 * `created_by = auth.uid()` and `user_id = auth.uid()` here.
 *
 * Requires a database, gated like the rest.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('creating a practice', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let alice: { id: string; token: string };
  let bob: { id: string; token: string };
  const created: string[] = [];

  const post = (path: string, token: string, body: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });

  /**
   * Status plus the first inserted row.
   *
   * The route answers an insert with an ARRAY, one entry per row sent, even
   * for a single object — and the body can only be read once, so status and
   * payload are taken together here rather than at each call site.
   */
  async function insert(path: string, token: string, body: unknown) {
    const response = await post(path, token, body);
    const text = await response.text();
    let first: any = null;
    try {
      const parsed = JSON.parse(text);
      first = Array.isArray(parsed) ? parsed[0] : parsed;
    } catch {
      // Non-JSON error body; `text` carries it into the assertion message.
    }
    return { status: response.status, row: first, text };
  }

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
      const email = `practice-${id}@test.local`;
      await db.withoutActor(async (tx) => {
        await tx.query(
          `INSERT INTO public.users (id, email, email_confirmed_at)
           VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
          [id, email],
        );
        // V1 is paid-only: without an active subscription every /data and
        // /rpc call answers 402 before reaching the code under test.
        await tx.query(
          `INSERT INTO public.gptdoc_subscriptions (user_id, plan_key, status) VALUES ($1, 'pro_monthly', 'active')`,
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
      if (created.length > 0) {
        await tx.query(`DELETE FROM public.practices WHERE id = ANY($1::uuid[])`, [created]);
      }
      await tx.query(`DELETE FROM public.gptdoc_subscriptions WHERE user_id = ANY($1::uuid[])`, [[alice.id, bob.id]]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1::uuid[])`, [[alice.id, bob.id]]);
    });
    await new Promise<void>((r) => api.close(() => r()));
    await db?.pool.end();
  });

  it('returns the practice it just inserted', async () => {
    // The whole bug in one assertion. This returned 403 — the insert happened
    // and RETURNING could not see it — so practice creation was impossible.
    const { status, row, text } = await insert('/data/practices?select=*', alice.token, {
      name: 'Test Practice',
      country: 'US',
      subdivision: 'California',
      created_by: alice.id,
    });

    assert.equal(status, 201, text);
    created.push(row.id);
    assert.equal(row.country, 'US');
    assert.equal(row.subdivision, 'California');
  });

  it('returns the owner membership it just inserted', async () => {
    const practice = await insert('/data/practices?select=*', alice.token, {
      name: 'Membership Practice',
      country: 'CA',
      created_by: alice.id,
    });
    assert.equal(practice.status, 201, practice.text);
    created.push(practice.row.id);

    // The second half. Without this row the practice has no members: it cannot
    // be administered and no jurisdiction can be read from it.
    const { status, row, text } = await insert('/data/practice_members?select=*', alice.token, {
      practice_id: practice.row.id,
      user_id: alice.id,
      role: 'owner',
    });

    assert.equal(status, 201, text);
    assert.equal(row.role, 'owner');
    assert.equal(row.is_active, true);
  });

  it('creates the practice and its owner membership in one call', async () => {
    // The atomic path. As two requests there is no transaction across them, so
    // a failure after the first left a practice nobody was a member of.
    const response = await fetch(`${baseUrl}/rpc/create_practice`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${alice.token}` },
      body: JSON.stringify({ p_name: '  Atomic Clinic  ', p_country: 'US', p_subdivision: 'Ohio' }),
    });
    const text = await response.text();
    assert.equal(response.status, 200, text);
    const row = JSON.parse(text) as { id: string; name: string; country: string; created_by: string };
    created.push(row.id);

    assert.equal(row.name, 'Atomic Clinic', 'the name is trimmed by the function');
    assert.equal(row.country, 'US');
    assert.equal(row.created_by, alice.id, 'created_by comes from auth.uid(), not the request body');

    // The membership the two-request version could fail to write.
    const members = await fetch(
      `${baseUrl}/data/practice_members?select=*&practice_id=eq.${row.id}`,
      { headers: { authorization: `Bearer ${alice.token}` } },
    );
    const rows = (await members.json()) as Array<{ user_id: string; role: string }>;
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.user_id, alice.id);
    assert.equal(rows[0]!.role, 'owner');
  });

  it('writes neither row when the practice is rejected', async () => {
    // Atomicity is the whole point, so it is asserted rather than assumed: a
    // blank name is refused by the function after nothing has been written,
    // and no stray membership is left behind.
    const before = await db.withoutActor(async (tx) =>
      (await tx.query<{ n: string }>(`SELECT count(*) AS n FROM public.practice_members`)).rows[0]!.n,
    );

    const response = await fetch(`${baseUrl}/rpc/create_practice`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${alice.token}` },
      body: JSON.stringify({ p_name: '   ' }),
    });
    assert.equal(response.status, 400, await response.text());

    const after = await db.withoutActor(async (tx) =>
      (await tx.query<{ n: string }>(`SELECT count(*) AS n FROM public.practice_members`)).rows[0]!.n,
    );
    assert.equal(after, before, 'a rejected create must leave no membership behind');
  });

  it('exposes only the allowlisted functions', async () => {
    // The RPC surface is a fixed list, not the schema's functions at large.
    const response = await fetch(`${baseUrl}/rpc/is_practice_admin`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${alice.token}` },
      body: JSON.stringify({}),
    });
    assert.equal(response.status, 404);
  });

  it('refuses to let one clinician create a practice in another name', async () => {
    // The insert policy tightened from "any authenticated user" to "the row
    // must name you", so this is the check that the tightening is real rather
    // than a comment.
    const { status } = await insert('/data/practices?select=*', alice.token, {
      name: 'Not Mine',
      country: 'CA',
      created_by: bob.id,
    });
    assert.equal(status, 403);
  });

  it('refuses self-enrolment as owner of a practice the user did not create', async () => {
    // The old non-admin branch was `user_id = me AND role = 'owner'` with the
    // practice unconstrained, so anyone could make themselves owner of any
    // practice. Migration 0011 and the app-layer policy now require that the
    // practice was created by the person enrolling.
    const practice = await insert('/data/practices?select=*', alice.token, {
      name: 'Owned By Alice',
      country: 'CA',
      created_by: alice.id,
    });
    assert.equal(practice.status, 201, practice.text);
    created.push(practice.row.id);

    const attempt = await insert('/data/practice_members?select=*', bob.token, {
      practice_id: practice.row.id,
      user_id: bob.id,
      role: 'owner',
    });
    assert.equal(attempt.status, 403, attempt.text);

    // And the database refuses it too, independently of the app layer.
    await assert.rejects(
      db.withActor({ userId: bob.id, email: `practice-${bob.id}@test.local` }, (tx) =>
        tx.query(
          `INSERT INTO public.practice_members (practice_id, user_id, role) VALUES ($1, $2, 'owner')`,
          [practice.row.id, bob.id],
        ),
      ),
      /row-level security/,
    );

    const { rows } = await db.withoutActor((tx) =>
      tx.query(`SELECT 1 FROM public.practice_members WHERE practice_id = $1 AND user_id = $2`, [
        practice.row.id,
        bob.id,
      ]),
    );
    assert.equal(rows.length, 0);
  });

  it('does not show a practice to someone with no connection to it', async () => {
    const practice = await insert('/data/practices?select=*', alice.token, {
      name: 'Alice Only',
      country: 'CA',
      created_by: alice.id,
    });
    assert.equal(practice.status, 201, practice.text);
    created.push(practice.row.id);
    const id = practice.row.id;

    // created_by widened the SELECT policy; this is the assertion that it
    // widened it by exactly one person and not to everybody.
    const response = await fetch(`${baseUrl}/data/practices?select=*&id=eq.${id}`, {
      headers: { authorization: `Bearer ${bob.token}` },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), []);
  });
});
