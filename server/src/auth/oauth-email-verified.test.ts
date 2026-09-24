import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * What the Google callback is allowed to believe about an address.
 *
 * upsertOAuthUser matches on the email and nothing else — `ON CONFLICT
 * (email) DO UPDATE` — which is the right identity model only if the address
 * in the OAuth response is one Google has actually verified. `email_verified`
 * is the field that says so, and it was destructured out of the userinfo
 * response and then never read.
 *
 * That gap is worse than the pre-hijack it sits next to. The pre-hijack needs
 * the victim's account to be unconfirmed; this one adopts any account with a
 * matching address, confirmed or not, password or not, charts and all. Anyone
 * able to obtain a Google identity asserting `victim@clinic.ca` with
 * `email_verified: false` gets a session as that clinician.
 *
 * Google is stubbed at `globalThis.fetch`. The token exchange and userinfo
 * calls are plain `fetch` calls in oauth.ts, so replacing it is enough to
 * drive the callback all the way to the upsert without network access or real
 * credentials — everything else, including this test's own requests to the
 * server under test, is delegated to the real implementation.
 *
 * Requires a database, gated like the other integration tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('OAuth email verification', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  const realFetch = globalThis.fetch;
  const accounts: string[] = [];

  /** What the stubbed userinfo endpoint returns for the next callback. */
  let profile: Record<string, unknown> = {};

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';

    const { buildApp } = await import('../app.js');
    db = await import('../db.js');

    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      const [input, init] = args;
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith('https://oauth2.googleapis.com/token')) {
        return Response.json({ access_token: 'stub-access-token' });
      }
      if (url.startsWith('https://www.googleapis.com/oauth2/v3/userinfo')) {
        return Response.json(profile);
      }
      return realFetch(input, init);
    }) as typeof fetch;

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.users WHERE email = ANY($1)`, [accounts]);
    });
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool.end();
  });

  /**
   * A full callback: start the flow to get a matched state/cookie pair, then
   * come back with them and whatever `profile` currently says.
   */
  async function signInWithGoogle(
    googleProfile: Record<string, unknown>,
  ): Promise<{ error: string | null; refreshCookie: string | null }> {
    profile = googleProfile;

    const started = await realFetch(`${baseUrl}/auth/google/start`, { redirect: 'manual' });
    const state = new URL(started.headers.get('location')!).searchParams.get('state')!;
    const csrfCookie = started.headers.get('set-cookie')!.split(';')[0]!;

    const res = await realFetch(
      `${baseUrl}/auth/google/callback?code=stub-code&state=${encodeURIComponent(state)}`,
      { redirect: 'manual', headers: { Cookie: csrfCookie } },
    );

    const location = new URL(res.headers.get('location')!);
    const setCookie = res.headers.get('set-cookie');
    return {
      error: location.searchParams.get('error'),
      refreshCookie: setCookie?.includes('gptdoc_rt=') ? setCookie : null,
    };
  }

  const address = (label: string) => {
    const email = `oauth-verified-${label}-${randomUUID()}@example.test`;
    accounts.push(email);
    return email;
  };

  async function accountExists(email: string): Promise<boolean> {
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query(`SELECT 1 FROM public.users WHERE email = $1`, [email]);
      return rows.length > 0;
    });
  }

  it('signs in an address Google says it verified', async () => {
    // The premise: the stub drives a real sign-in end to end, so a refusal
    // below is the check under test and not the harness failing to work.
    const email = address('happy');
    const { error, refreshCookie } = await signInWithGoogle({ email, email_verified: true });

    assert.equal(error, null);
    assert.ok(refreshCookie, 'a verified Google address must sign in');
    assert.ok(await accountExists(email));
  });

  it('refuses an address Google says it has not verified', async () => {
    const email = address('unverified');
    const { error, refreshCookie } = await signInWithGoogle({ email, email_verified: false });

    assert.equal(error, 'email_unverified');
    assert.equal(refreshCookie, null, 'an unverified address was handed a session');
    assert.equal(await accountExists(email), false, 'an unverified address created an account');
  });

  it('refuses a response that omits the field entirely', async () => {
    // Not a hypothetical shape to be permissive about: an absent
    // `email_verified` means the response is not the one this code was
    // written against, and the permissive reading of it costs a chart.
    const email = address('absent');
    const { error, refreshCookie } = await signInWithGoogle({ email });

    assert.equal(error, 'email_unverified');
    assert.equal(refreshCookie, null);
    assert.equal(await accountExists(email), false);
  });

  it('does not let an unverified claim adopt an existing account', async () => {
    // The consequence that matters. upsertOAuthUser matches on the address, so
    // without the check this is not a stray signup — it is a session on
    // somebody else's chart, and the account looks untouched afterwards.
    const { register } = await import('./registration.js');
    const email = address('adopt');
    await register(email, 'Clinician-Own-Password-42', { full_name: 'Clinician' });
    const before = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        `UPDATE public.users SET email_confirmed_at = now() WHERE email = $1 RETURNING id`,
        [email],
      );
      return rows[0]!.id;
    });

    const { error, refreshCookie } = await signInWithGoogle({
      email,
      email_verified: false,
      name: 'Not The Clinician',
    });

    assert.equal(error, 'email_unverified');
    assert.equal(refreshCookie, null, 'an unverified claim was handed the clinician’s session');

    const after = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ id: string; user_metadata: Record<string, unknown> }>(
        `SELECT id, user_metadata FROM public.users WHERE email = $1`,
        [email],
      );
      return rows[0]!;
    });
    assert.equal(after.id, before, 'the existing account must not be replaced');
    assert.equal(
      after.user_metadata.full_name,
      'Clinician',
      'the refused claim still rewrote the account it was refused for',
    );
  });
});
