import { syntheticDoctorMetadata } from './synthetic-registration.js';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * Refresh-token reuse is theft detection. It is also what a second tab, a
 * retried POST and a new Playwright page look like, and treating those as
 * theft signed the clinician out of a live session. These tests hold the
 * distinction: concurrent and immediately-replayed presentations stay signed
 * in; a replay after the grace window still revokes the family.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

const PASSWORD = 'refresh-Test-Password-42';
const ctx = { ip: '127.0.0.1', userAgent: 'refresh-rotation-test' };

describe('refresh token rotation', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  let auth: typeof import('./service.js');
  let register: typeof import('./registration.js').register;
  const emails: string[] = [];

  before(async () => {
    db = await import('../db.js');
    auth = await import('./service.js');
    ({ register } = await import('./registration.js'));
  });

  after(async () => {
    if (!db || emails.length === 0) return;
    await db.withoutActor(async (tx) => {
      await tx.query(
        `DELETE FROM public.refresh_tokens
          WHERE user_id IN (SELECT id FROM public.users WHERE email = ANY($1))`,
        [emails],
      );
      await tx.query(`DELETE FROM public.login_attempts WHERE email = ANY($1)`, [emails]);
      await tx.query(`DELETE FROM public.users WHERE email = ANY($1)`, [emails]);
    });
  });

  async function signedIn(): Promise<{ email: string; refreshToken: string }> {
    const email = `refresh-${randomUUID()}@example.test`;
    emails.push(email);
    await register({ email, password: PASSWORD, accountType: 'doctor', userMetadata: syntheticDoctorMetadata('Refresh Clinician') });
    await db.withoutActor(async (tx) => {
      await tx.query(`UPDATE public.users SET email_confirmed_at = now() WHERE email = $1`, [
        email,
      ]);
    });
    const outcome = await auth.login(email, PASSWORD, ctx);
    if (outcome.requiresTwoFactor) throw new Error('test account unexpectedly has 2FA');
    return { email, refreshToken: outcome.session.refreshToken };
  }

  async function reuseRevocations(email: string): Promise<number> {
    const { rows } = await db.withoutActor(async (tx) =>
      tx.query<{ n: string }>(
        `SELECT count(*)::text AS n
           FROM public.refresh_tokens rt
           JOIN public.users u ON u.id = rt.user_id
          WHERE u.email = $1 AND rt.revoked_reason = 'reuse_detected'`,
        [email],
      ),
    );
    return Number(rows[0]?.n ?? 0);
  }

  it('resumes an unused token without rotating it, so a second tab can share it', async () => {
    const { refreshToken } = await signedIn();
    const first = await auth.refresh(refreshToken, ctx);
    const second = await auth.refresh(refreshToken, ctx);
    assert.equal(first.refreshToken, refreshToken);
    assert.equal(second.refreshToken, refreshToken);
    assert.ok(first.accessToken);
    assert.ok(second.accessToken);
    // Access JWTs are second-resolution. Two resumes in the same second can
    // be bitwise-equal; what matters is the refresh cookie stayed live.
    const { verifyAccessToken } = await import('./tokens.js');
    const a = await verifyAccessToken(first.accessToken);
    const b = await verifyAccessToken(second.accessToken);
    assert.equal(a.sub, b.sub);
    assert.equal(a.email, first.user.email);
  });

  it('lets two in-flight exchanges of the same cookie both succeed', async () => {
    const { email, refreshToken } = await signedIn();
    const [a, b] = await Promise.all([
      auth.refresh(refreshToken, ctx),
      auth.refresh(refreshToken, ctx),
    ]);
    assert.ok(a.accessToken);
    assert.ok(b.accessToken);
    assert.equal(await reuseRevocations(email), 0);
  });

  it('revokes the family when a used token is replayed after the grace window', async () => {
    const { email, refreshToken } = await signedIn();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `UPDATE public.refresh_tokens rt
            SET used_at = now() - interval '1 hour',
                issued_at = now() - interval '2 hours'
          WHERE rt.user_id = (SELECT id FROM public.users WHERE email = $1)`,
        [email],
      );
    });

    await assert.rejects(() => auth.refresh(refreshToken, ctx), (err: unknown) => {
      assert.ok(err instanceof auth.AuthError);
      assert.equal(err.status, 401);
      return true;
    });

    assert.ok(await reuseRevocations(email) > 0);
  });

  it('issues a successor, rather than revoking, when a just-rotated token is replayed', async () => {
    const { email, refreshToken } = await signedIn();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `UPDATE public.refresh_tokens rt
            SET used_at = now(),
                issued_at = now() - interval '2 hours'
          WHERE rt.user_id = (SELECT id FROM public.users WHERE email = $1)`,
        [email],
      );
    });

    const next = await auth.refresh(refreshToken, ctx);
    assert.ok(next.accessToken);
    assert.notEqual(next.refreshToken, refreshToken);
    assert.equal(await reuseRevocations(email), 0);
  });
});
