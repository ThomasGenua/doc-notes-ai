import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

/**
 * Sign-in limits at clinic scale.
 *
 * Issue #36. `/auth/login` was capped at 10 REQUESTS per 15 minutes keyed on
 * IP, and a family practice has one internet connection — so ten sign-ins per
 * quarter hour for everybody, and staff arriving together locked each other out
 * by succeeding.
 *
 * The brute-force defence was never that limit. login() already counted
 * failures per account from login_attempts and refused after five. What was
 * missing was a per-address failure ceiling for spraying, a Retry-After anyone
 * could act on, and a request limit sized for more than one person.
 *
 * The first test is the one that matters: it is the property the old design got
 * wrong, and the one a future security change is most likely to break again.
 *
 * Requires a database, gated like the rest.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

const PASSWORD = 'limits-Test-Password-42';

describe('sign-in limits', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  const accounts: string[] = [];

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    // The request counter and the failure lockout are different controls, and a
    // 429 from one looks exactly like a 429 from the other. Raised out of the
    // way so these assertions are unambiguously about the failure lockout; the
    // request counter is covered by middleware.test.ts.
    process.env.LOGIN_REQUESTS_PER_MINUTE = '10000';

    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    const { register } = await import('./registration.js');

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;

    for (let i = 0; i < 12; i++) {
      const email = `limits-${randomUUID()}@example.test`;
      await register(email, PASSWORD, { full_name: `Clinician ${i}` });
      await db.withoutActor(async (tx) => {
        await tx.query(`UPDATE public.users SET email_confirmed_at = now() WHERE email = $1`, [
          email,
        ]);
      });
      accounts.push(email);
    }
  });

  beforeEach(async () => {
    // Everything recent from this address, not just this suite's emails.
    //
    // The per-IP spray ceiling counts failures from one source regardless of
    // which account they targeted, and a suite whose job is to produce failed
    // logins trips it against itself — which is the same "the harness is denser
    // than a clinic" problem issue #36 is about, arriving from the other side.
    // Clearing the address is what makes each test start from a known state.
    //
    // Only the reasons the two counters read, and only from the address these
    // requests come from (or this suite's own addresses). Other suites run
    // concurrently against the same database and depend on rows of their own:
    // two-factor-login.test.ts on 'bad_2fa_code', account-security.test.ts on
    // re-authentication failures and seeded history. Neither counter ever
    // reads those, so leaving them costs this suite nothing, and deleting them
    // intermittently wiped another suite's in-progress count instead.
    await db.withoutActor(async (tx) => {
      await tx.query(
        `DELETE FROM public.login_attempts
          WHERE created_at > now() - interval '1 hour'
            AND failure_reason IN ('bad_password', 'no_such_user', 'locked_out')
            AND (ip_address = '127.0.0.1'::inet OR email LIKE 'limits-%' OR email LIKE 'no-such-%')`,
      );
    });
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.login_attempts WHERE email = ANY($1)`, [accounts]);
      await tx.query(`DELETE FROM public.users WHERE email = ANY($1)`, [accounts]);
    });
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool.end();
  });

  const login = (email: string, password: string) =>
    fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });

  it('lets a whole clinic sign in from one address', async () => {
    // The defect. Twelve successful sign-ins from one IP; under the old
    // 10-per-15-minutes request cap the eleventh was refused.
    for (const email of accounts) {
      assert.equal((await login(email, PASSWORD)).status, 200, `${email} could not sign in`);
    }
  });

  it('locks an account after repeated wrong passwords', async () => {
    const email = accounts[0]!;
    for (let i = 0; i < 5; i++) {
      assert.equal((await login(email, 'wrong-password')).status, 401);
    }

    const res = await login(email, 'wrong-password');
    assert.equal(res.status, 429);
    const body = (await res.json()) as { code: string; retryAfterSeconds: number };
    assert.equal(body.code, 'too_many_attempts');
  });

  it('tells the caller when to come back, and does not overstate it', async () => {
    // Retry-After exists so a refused client can say something true rather than
    // rendering an empty screen. It counts to when the oldest failure ages out,
    // not to the end of the window — telling someone to wait fifteen minutes
    // when they may retry in forty seconds teaches them to ignore the message.
    const email = accounts[1]!;
    for (let i = 0; i < 6; i++) await login(email, 'wrong-password');

    const res = await login(email, 'wrong-password');
    assert.equal(res.status, 429);

    const header = Number(res.headers.get('Retry-After'));
    assert.ok(header > 0, 'Retry-After must be set');
    assert.ok(header <= 15 * 60, 'and must not exceed the lockout window');

    const body = (await res.json()) as { retryAfterSeconds: number };
    assert.equal(body.retryAfterSeconds, header, 'body must agree with the header');
  });

  it('does not let one locked account lock out a colleague', async () => {
    // The point of scoping to the account rather than the connection: one
    // person fumbling their password must not stop the room working.
    for (let i = 0; i < 6; i++) await login(accounts[2]!, 'wrong-password');

    assert.equal((await login(accounts[3]!, PASSWORD)).status, 200);
  });

  it('refuses a locked account even with the right password', async () => {
    // Otherwise the lockout is decorative: an attacker guessing correctly on
    // the sixth attempt would be let in.
    const email = accounts[4]!;
    for (let i = 0; i < 5; i++) await login(email, 'wrong-password');

    assert.equal((await login(email, PASSWORD)).status, 429);
  });

  it('reports the same thing for an account that does not exist', async () => {
    // The response must not become an account-existence oracle.
    const unknown = `no-such-${randomUUID()}@example.test`;
    for (let i = 0; i < 5; i++) {
      assert.equal((await login(unknown, 'wrong-password')).status, 401);
    }

    const res = await login(unknown, 'wrong-password');
    assert.equal(res.status, 429);
    assert.equal(((await res.json()) as { code: string }).code, 'too_many_attempts');
  });

  it('stops one address spraying many accounts', async () => {
    // No single account reaches its own lockout, so the per-account check never
    // fires — this is what the per-IP failure ceiling is for. Seeded directly
    // rather than driven through 100 real sign-ins, because each one hashes a
    // password on purpose and the point here is the counting, not the hashing.
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.login_attempts (email, succeeded, failure_reason, ip_address)
         SELECT 'limits-spray-' || g || '@example.test', false, 'bad_password', $1
           FROM generate_series(1, 100) g`,
        // The address the server actually records for these requests. Seeding
        // '::ffff:127.0.0.1' looks equivalent and is a different inet value, so
        // the rows would not be counted and the test would pass vacuously.
        ['127.0.0.1'],
      );
    });

    try {
      // A different account, never touched, from the same address.
      const res = await login(accounts[5]!, PASSWORD);
      assert.equal(res.status, 429, 'spraying from one address must be refused');
      assert.equal(((await res.json()) as { code: string }).code, 'too_many_attempts');
    } finally {
      await db.withoutActor(async (tx) => {
        await tx.query(`DELETE FROM public.login_attempts WHERE email LIKE 'limits-spray-%'`);
      });
    }
  });

  it('does not let a blocked attacker extend the block on everyone else', async () => {
    // Blocked attempts are recorded as 'locked_out', which the counters
    // exclude. Without that, hammering during a lock keeps renewing it — the
    // brute-force defence becomes a denial of service against the practice.
    const email = accounts[6]!;
    for (let i = 0; i < 6; i++) await login(email, 'wrong-password');

    const before = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.login_attempts
          WHERE email = $1 AND failure_reason IN ('bad_password', 'no_such_user')`,
        [email],
      );
      return Number(rows[0]!.n);
    });

    for (let i = 0; i < 3; i++) await login(email, 'wrong-password');

    const afterCount = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.login_attempts
          WHERE email = $1 AND failure_reason IN ('bad_password', 'no_such_user')`,
        [email],
      );
      return Number(rows[0]!.n);
    });

    assert.equal(afterCount, before, 'attempts during a lock must not count toward it');
  });
});
