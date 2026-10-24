import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * A physician managing their own row in the public find-a-doctor directory.
 *
 * Every write here is scoped by `withActor`, so the claim worth proving is
 * that ownership actually holds: a physician sees and edits only their own
 * listing, an incomplete row cannot be marked public, and the validation
 * error names the missing field the same way the database constraint would
 * — rather than a caller finding out from a 500 naming a table they have
 * never heard of.
 *
 * Requires a database, gated like the other integration tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('managing your own directory listing', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  const physicianIds: string[] = [];

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.physician_directory_listings WHERE physician_id = ANY($1)`, [
        physicianIds,
      ]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1)`, [physicianIds]);
    });
    await db?.pool.end();
    if (db?.adminPool !== db?.pool) await db?.adminPool.end();
  });

  async function account(): Promise<{ userId: string; token: string }> {
    const userId = randomUUID();
    physicianIds.push(userId);
    const email = `directory-listing-${userId}@test.local`;
    await db.withoutActor((tx) =>
      tx.query(`INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`, [
        userId,
        email,
      ]),
    );
    const { issueAccessToken } = await import('../auth/tokens.js');
    return { userId, token: await issueAccessToken({ userId, email }) };
  }

  const get = (token: string) =>
    fetch(`${baseUrl}/account/directory-listing`, { headers: { Authorization: `Bearer ${token}` } });
  const put = (token: string, body: Record<string, unknown>) =>
    fetch(`${baseUrl}/account/directory-listing`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  const fullListing = {
    listedPublicly: true,
    displayName: 'Dr. Jane Smith',
    specialty: 'Family Medicine',
    city: 'Ottawa',
    region: 'ON',
    acceptingNewPatients: true,
    contactUrl: 'https://example.ca/book',
    bio: '',
  };

  it('returns an empty, unlisted default before anyone has saved one', async () => {
    const { token } = await account();
    const res = await get(token);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { listed_publicly: boolean };
    assert.equal(body.listed_publicly, false);
  });

  it('refuses to publish a listing missing a required field', async () => {
    const { token } = await account();
    const res = await put(token, { ...fullListing, city: '' });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /city/i);
  });

  it('allows turning the listing off with everything blank', async () => {
    const { token } = await account();
    const res = await put(token, {
      listedPublicly: false,
      displayName: '',
      specialty: '',
      city: '',
      region: '',
      acceptingNewPatients: true,
      contactUrl: '',
      bio: '',
    });
    assert.equal(res.status, 200);
  });

  it('saves and returns a complete public listing', async () => {
    const { token } = await account();
    const res = await put(token, fullListing);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { display_name: string; listed_publicly: boolean };
    assert.equal(body.display_name, 'Dr. Jane Smith');
    assert.equal(body.listed_publicly, true);
  });

  it('a saved listing is then returned by GET, unchanged', async () => {
    const { token } = await account();
    await put(token, fullListing);
    const body = (await (await get(token)).json()) as { specialty: string };
    assert.equal(body.specialty, 'Family Medicine');
  });

  it('one physician never sees or overwrites another physician’s listing', async () => {
    const a = await account();
    const b = await account();

    await put(a.token, { ...fullListing, displayName: 'Dr. A' });
    await put(b.token, { ...fullListing, displayName: 'Dr. B' });

    const aListing = (await (await get(a.token)).json()) as { display_name: string };
    const bListing = (await (await get(b.token)).json()) as { display_name: string };
    assert.equal(aListing.display_name, 'Dr. A');
    assert.equal(bListing.display_name, 'Dr. B');

    // Physician A cannot reach physician B's row through their own token no
    // matter what identifies B in the body — the route must never read an
    // id from the request and use it in place of req.actor.userId. Both
    // spellings a client might plausibly send are tried.
    await put(a.token, { ...fullListing, displayName: 'Impersonating A as B', physicianId: b.userId });
    await put(a.token, { ...fullListing, displayName: 'Impersonating A as B', physician_id: b.userId });
    const bStillB = (await (await get(b.token)).json()) as { display_name: string };
    assert.equal(bStillB.display_name, 'Dr. B');
  });

  it('refuses a session with no bearer token', async () => {
    const res = await fetch(`${baseUrl}/account/directory-listing`);
    assert.equal(res.status, 401);
  });
});
