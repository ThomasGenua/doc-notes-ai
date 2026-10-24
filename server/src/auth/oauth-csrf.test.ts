import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { SignJWT } from 'jose';

/**
 * OAuth login CSRF: `/auth/google/callback` must refuse a `state` that this
 * browser did not receive from `/auth/google/start`, not just one that fails
 * to verify as a JWT.
 *
 * Before this fix, `state` was a signed JWT and nothing else — valid
 * signature and expiry were the only checks. `/auth/google/start` takes no
 * credentials, so anyone could call it themselves, get back a validly signed
 * `state`, and hand the resulting callback URL to a victim: the victim's
 * browser would complete the exchange using the attacker's own `code`+`state`
 * and end up with a session tied to the attacker's Google identity. A state
 * JWT that verifies is necessary but was never sufficient — these tests exist
 * to keep it that way.
 *
 * No real Google credentials are used or needed. GOOGLE_CLIENT_SECRET is left
 * unset, so a request that gets past the CSRF check fails at the
 * "not_configured" check immediately after — before any network call to
 * Google — which is what distinguishes "passed the CSRF gate" from "was
 * refused by it" without depending on network access in a test.
 *
 * Requires a database only because buildApp() wires up routes that need one
 * at import time; no auth route under test here touches it.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('OAuth login CSRF protection', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    delete process.env.GOOGLE_CLIENT_SECRET;

    const { buildApp } = await import('../app.js');
    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    if (api) await new Promise<void>((r) => api.close(() => r()));
  });

  const start = () => fetch(`${baseUrl}/auth/google/start`, { redirect: 'manual' });

  const callback = (query: string, cookie?: string) =>
    fetch(`${baseUrl}/auth/google/callback?${query}`, {
      redirect: 'manual',
      headers: cookie ? { Cookie: cookie } : {},
    });

  /** Pulls just the name=value pair out of a Set-Cookie header. */
  function cookiePair(setCookieHeader: string | null): string {
    assert.ok(setCookieHeader, 'expected /auth/google/start to set a cookie');
    return setCookieHeader.split(';')[0]!;
  }

  function errorFrom(location: string | null): string | null {
    assert.ok(location, 'expected a redirect Location header');
    return new URL(location).searchParams.get('error');
  }

  it('start() sets an httpOnly CSRF cookie alongside state', async () => {
    const res = await start();
    assert.equal(res.status, 302);

    const setCookie = res.headers.get('set-cookie');
    assert.ok(setCookie?.includes('gptdoc_oauth_csrf='));
    assert.ok(setCookie?.toLowerCase().includes('httponly'));

    const location = res.headers.get('location');
    assert.ok(location);
    assert.ok(new URL(location!).searchParams.get('state'), 'expected a state param toward Google');
  });

  it('refuses a real, validly-signed state when the CSRF cookie is missing entirely', async () => {
    const started = await start();
    const location = new URL(started.headers.get('location')!);
    const state = location.searchParams.get('state')!;

    // No Cookie header at all — the exact shape of a URL handed to a
    // different browser, which never received /start's Set-Cookie response.
    const res = await callback(`code=fake&state=${encodeURIComponent(state)}`);
    assert.equal(res.status, 302);
    assert.equal(errorFrom(res.headers.get('location')), 'invalid_state');
  });

  it('refuses a real, validly-signed state when the CSRF cookie does not match', async () => {
    const started = await start();
    const location = new URL(started.headers.get('location')!);
    const state = location.searchParams.get('state')!;

    const res = await callback(
      `code=fake&state=${encodeURIComponent(state)}`,
      'gptdoc_oauth_csrf=not-the-right-value',
    );
    assert.equal(res.status, 302);
    assert.equal(errorFrom(res.headers.get('location')), 'invalid_state');
  });

  it('proceeds past the CSRF check when state and cookie match', async () => {
    const started = await start();
    const location = new URL(started.headers.get('location')!);
    const state = location.searchParams.get('state')!;
    const cookie = cookiePair(started.headers.get('set-cookie'));

    const res = await callback(`code=fake&state=${encodeURIComponent(state)}`, cookie);
    assert.equal(res.status, 302);
    // Not invalid_state: with GOOGLE_CLIENT_SECRET unset, getting past the
    // CSRF check lands on not_configured next, before any call to Google.
    assert.equal(errorFrom(res.headers.get('location')), 'not_configured');
  });

  it('refuses a well-formed but unsigned state, cookie or not', async () => {
    const forged = await new SignJWT({ redirectTo: '/app', csrf: 'attacker-controlled' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(new TextEncoder().encode('not-the-real-signing-key'));

    const res = await callback(
      `code=fake&state=${encodeURIComponent(forged)}`,
      'gptdoc_oauth_csrf=attacker-controlled',
    );
    assert.equal(res.status, 302);
    assert.equal(errorFrom(res.headers.get('location')), 'invalid_state');
  });
});
