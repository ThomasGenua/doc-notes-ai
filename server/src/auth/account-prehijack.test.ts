import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Pre-hijacking an account through the passwordless doors.
 *
 * The attack needs no vulnerability in any single step; it needs two correct
 * steps in the wrong order.
 *
 *   1. An attacker registers victim@clinic.ca with a password they choose.
 *      The row is created with email_confirmed_at NULL. login() refuses them
 *      at its email_unconfirmed gate, and that gate is the only thing between
 *      them and the account.
 *   2. Nothing happens. The verification mail went to the victim's mailbox,
 *      which the attacker cannot read. The attacker waits.
 *   3. The victim signs in with Google, or clicks a magic link. Both land in
 *      createSessionFor(), which confirms the address — correctly, they just
 *      proved control of it — and, before this fix, left the password alone.
 *   4. The gate in step 1 is now open. The attacker signs in with the password
 *      from step 1 and has the victim's charts.
 *
 * What makes it worth a test rather than a comment is that the victim's own
 * sign-in is what arms it, and the account looks entirely normal afterwards:
 * a confirmed user with a password, indistinguishable from one who set it
 * themselves. Nothing in the audit trail says anything went wrong.
 *
 * Both doors are exercised because both are real, and because the fix lives in
 * the function they share rather than in either route.
 *
 * Requires a database, gated like the other integration tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

const ATTACKER_PASSWORD = 'attacker-Chosen-Password-42';

describe('account pre-hijacking', { skip: !HAS_DB }, () => {
  let api: Server;
  let baseUrl = '';
  let db: typeof import('../db.js');
  let service: typeof import('./service.js');
  let tokens: typeof import('./tokens.js');
  const accounts: string[] = [];
  const mailbox = mkdtempSync(join(tmpdir(), 'prehijack-mail-'));

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    // Read when the mailer loads, so before anything imports it.
    process.env.MAIL_CAPTURE_DIR = mailbox;
    delete process.env.RESEND_API_KEY;
    process.env.LOGIN_REQUESTS_PER_MINUTE = '10000';

    const { buildApp } = await import('../app.js');
    db = await import('../db.js');
    service = await import('./service.js');
    tokens = await import('./tokens.js');

    api = createServer(buildApp());
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`DELETE FROM public.login_attempts WHERE email = ANY($1)`, [accounts]);
      await tx.query(`DELETE FROM public.users WHERE email = ANY($1)`, [accounts]);
    });
    if (api) await new Promise<void>((r) => api.close(() => r()));
    await db?.pool.end();
    rmSync(mailbox, { recursive: true, force: true });
  });

  /** What reached this address, oldest first. */
  const mailTo = (email: string) =>
    readdirSync(mailbox)
      .sort()
      .map((file) => JSON.parse(readFileSync(join(mailbox, file), 'utf8')) as { to: string; subject: string; text: string })
      .filter((mail) => mail.to === email);
  const tokenIn = (text: string) => /[?&]token=([A-Za-z0-9_-]+)/.exec(text)?.[1] ?? '';
  const post = (path: string, body: unknown) =>
    fetch(`${baseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  /**
   * Step 1 of the attack, through the real registration route: an account
   * squatting on an address, with a password, never confirmed.
   */
  async function squattedAccount(label: string): Promise<{ email: string; id: string }> {
    const { register } = await import('./registration.js');
    const email = `prehijack-${label}-${randomUUID()}@example.test`;
    await register(email, ATTACKER_PASSWORD, { full_name: 'Squatter' });
    accounts.push(email);

    const id = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ id: string; email_confirmed_at: Date | null }>(
        `SELECT id, email_confirmed_at FROM public.users WHERE email = $1`,
        [email],
      );
      assert.equal(rows[0]!.email_confirmed_at, null, 'registration must not self-confirm');
      return rows[0]!.id;
    });
    return { email, id };
  }

  const signIn = (email: string, password: string) =>
    fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });

  async function passwordHash(email: string): Promise<string | null> {
    return db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ encrypted_password: string | null }>(
        `SELECT encrypted_password FROM public.users WHERE email = $1`,
        [email],
      );
      return rows[0]!.encrypted_password;
    });
  }

  /** A usable magic-link token for `userId`, minted the way the mailer does. */
  async function magicLinkToken(userId: string): Promise<string> {
    const { token, hash } = tokens.generateOneTimeToken();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.one_time_tokens (user_id, purpose, token_hash, expires_at)
         VALUES ($1, 'magic_link', $2, now() + interval '15 minutes')`,
        [userId, hash],
      );
    });
    return token;
  }

  it('leaves the squatter locked out before the victim signs in', async () => {
    // The premise. If this fails the rest proves nothing, because the attacker
    // could have got in without waiting for anybody.
    const { email } = await squattedAccount('premise');

    const res = await signIn(email, ATTACKER_PASSWORD);
    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { code?: string }).code, 'email_unconfirmed');
  });

  it('does not arm the squatter when the victim signs in with Google', async () => {
    // createSessionFor is what the OAuth callback calls once Google has
    // confirmed the address belongs to the person at the keyboard.
    const { email, id } = await squattedAccount('oauth');

    const outcome = await service.createSessionFor(id, { ip: '127.0.0.1' });
    assert.equal(outcome.requiresTwoFactor, false, 'the victim must be signed in');

    const res = await signIn(email, ATTACKER_PASSWORD);
    assert.equal(
      res.status,
      401,
      'the password set before the address was proven still worked after it was',
    );
    assert.equal(((await res.json()) as { code?: string }).code, 'invalid_credentials');
  });

  it('does not arm the squatter when the victim clicks a magic link', async () => {
    // Same function, the other door, driven through the real route — the fix
    // has to be in what they share, not in the OAuth callback.
    const { email, id } = await squattedAccount('magic');

    const consumed = await fetch(`${baseUrl}/auth/magic-link/consume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: await magicLinkToken(id) }),
    });
    assert.equal(consumed.status, 200);
    assert.ok(((await consumed.json()) as { accessToken?: string }).accessToken);

    const res = await signIn(email, ATTACKER_PASSWORD);
    assert.equal(res.status, 401);
  });

  it('clears the password rather than merely refusing the sign-in', async () => {
    // A 401 could come from a lockout, a rate limit, or a wrong-password
    // typo. The claim is stronger than "that attempt failed": the hash is
    // gone, so no password at all opens this account until somebody sets one
    // through a flow that proves the address.
    const { email, id } = await squattedAccount('cleared');
    assert.ok(await passwordHash(email), 'the squatter did set a password');

    await service.createSessionFor(id, { ip: '127.0.0.1' });

    assert.equal(await passwordHash(email), null);
  });

  it('confirms the address it just cleared the password on', async () => {
    // The clear must not come at the cost of the confirmation. If it did, the
    // victim would be back at the email_unconfirmed gate on their next
    // password sign-in — and the feature this whole line exists for, adopting
    // an unconfirmed account at a passwordless door, would be gone.
    const { email, id } = await squattedAccount('confirms');

    await service.createSessionFor(id, { ip: '127.0.0.1' });

    const confirmed = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ email_confirmed_at: Date | null }>(
        `SELECT email_confirmed_at FROM public.users WHERE email = $1`,
        [email],
      );
      return rows[0]!.email_confirmed_at;
    });
    assert.notEqual(confirmed, null);
  });

  it('lets the victim take the account back with a password reset', async () => {
    // Clearing is not a lockout. The recovery path is the ordinary one, and it
    // has to work, because for a clinician who simply never clicked their own
    // verification mail this is indistinguishable from the attack and their
    // password disappears too.
    const { email, id } = await squattedAccount('recovery');
    await service.createSessionFor(id, { ip: '127.0.0.1' });

    const { resetPassword } = await import('./registration.js');
    const reset = 'Victim-Chosen-Password-42';
    const { token, hash } = tokens.generateOneTimeToken();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.one_time_tokens (user_id, purpose, token_hash, expires_at)
         VALUES ($1, 'password_reset', $2, now() + interval '1 hour')`,
        [id, hash],
      );
    });
    await resetPassword(token, reset);

    const res = await signIn(email, reset);
    assert.equal(res.status, 200);
    assert.ok(((await res.json()) as { accessToken?: string }).accessToken);

    // And the attacker's password is still no good afterwards.
    assert.equal((await signIn(email, ATTACKER_PASSWORD)).status, 401);
  });

  it('trusts neither password when an unconfirmed address is signed up twice, and lets its mailbox choose', async () => {
    // The victim signs up as if the squatter were not there, which used to keep
    // the squatter's password and send nothing: confirming from the first email
    // would then have opened the account to it.
    const { email } = await squattedAccount('twice');
    const answer = await post('/auth/register', { email, password: 'Victim-Own-Password-7' });
    assert.equal(answer.status, 201, 'the page must not say that the address was taken');
    assert.equal(await passwordHash(email), null);

    const [first, second] = mailTo(email);
    assert.match(second!.text, /signed up more than once/);
    assert.equal((await post('/auth/verify-email', { token: tokenIn(first!.text) })).status, 400, 'the squatter’s link still confirmed the address');

    const chosen = await post('/auth/password-reset/confirm', { token: tokenIn(second!.text), password: 'Mailbox-Chosen-Password-8' });
    assert.equal(chosen.status, 200);
    assert.equal((await signIn(email, 'Mailbox-Chosen-Password-8')).status, 200, 'the same link confirms the address');
    assert.notEqual((await signIn(email, ATTACKER_PASSWORD)).status, 200);
  });

  it('sends the link again when the same person signs up twice before confirming', async () => {
    const { email } = await squattedAccount('again');
    await post('/auth/register', { email, password: ATTACKER_PASSWORD });
    const [, second] = mailTo(email);
    assert.match(second!.text, /Confirm your email address/);
    assert.equal((await post('/auth/verify-email', { token: tokenIn(second!.text) })).status, 200);
    assert.equal((await signIn(email, ATTACKER_PASSWORD)).status, 200, 'their one password is kept');
  });

  it('tells the mailbox, and only the mailbox, that an address already has an account', async () => {
    const { email } = await squattedAccount('exists');
    await post('/auth/verify-email', { token: tokenIn(mailTo(email)[0]!.text) });
    const hash = await passwordHash(email);

    const stranger = `prehijack-new-${randomUUID()}@example.test`;
    accounts.push(stranger);
    const taken = await post('/auth/register', { email, password: 'Another-Password-9' });
    const fresh = await post('/auth/register', { email: stranger, password: 'Another-Password-9' });
    assert.deepEqual([taken.status, Object.keys((await taken.json()) as object)], [fresh.status, Object.keys((await fresh.json()) as object)]);

    assert.equal(await passwordHash(email), hash, 'signing up again must not touch the account');
    const mails = mailTo(email);
    assert.equal(mails.length, 2);
    assert.match(mails[1]!.subject, /already have/);
    // And "Resend", on the page that says an email was sent, does send one.
    assert.equal((await post('/auth/resend-verification', { email })).status, 202);
    assert.equal(mailTo(email).length, 3);
  });

  it('leaves a confirmed account its password when it signs in the same way', async () => {
    // The other half of the rule, and the one a blunt "always clear" would
    // break: a clinician who has both a password and Google sign-in must keep
    // the password after using Google. Only a password that predates any proof
    // of the address is suspect.
    const { register } = await import('./registration.js');
    const email = `prehijack-kept-${randomUUID()}@example.test`;
    const password = 'Legitimate-Own-Password-42';
    await register(email, password, { full_name: 'Clinician' });
    accounts.push(email);

    const id = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        `UPDATE public.users SET email_confirmed_at = now() WHERE email = $1 RETURNING id`,
        [email],
      );
      return rows[0]!.id;
    });

    await service.createSessionFor(id, { ip: '127.0.0.1' });

    assert.ok(await passwordHash(email), 'a confirmed account lost its password');
    assert.equal((await signIn(email, password)).status, 200);
  });

  it('revokes a session that somehow already existed on the unconfirmed account', async () => {
    // Defence in depth, and deliberately not reachable through the product:
    // login() refuses an unconfirmed account and createSessionFor is the only
    // other minter, so nothing should be able to put a live refresh token
    // here. The token is therefore inserted directly — "nothing should be able
    // to" is exactly the assumption the pre-hijack was built on, and if some
    // future door does mint one, whoever set the password it was minted
    // alongside must not keep a session past this point.
    const { id } = await squattedAccount('stale-session');
    const stale = tokens.generateRefreshToken();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.refresh_tokens (user_id, family_id, token_hash, expires_at)
         VALUES ($1, gen_random_uuid(), $2, now() + interval '30 days')`,
        [id, tokens.hashRefreshToken(stale)],
      );
    });

    await service.createSessionFor(id, { ip: '127.0.0.1' });

    const reason = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ revoked_reason: string | null }>(
        `SELECT revoked_reason FROM public.refresh_tokens WHERE token_hash = $1`,
        [tokens.hashRefreshToken(stale)],
      );
      return rows[0]!.revoked_reason;
    });
    assert.equal(reason, 'unverified_password_cleared');

    // And it is dead at the route, not merely marked in a column.
    const res = await fetch(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: `gptdoc_rt=${stale}` },
    });
    assert.equal(res.status, 401);
  });

  it('keeps the session it just issued while revoking the ones before it', async () => {
    // The revoke and the mint happen in the same transaction, so their order
    // is load-bearing: revoking after minting would sign the victim out of the
    // sign-in they are in the middle of.
    const { id } = await squattedAccount('own-session');

    const outcome = await service.createSessionFor(id, { ip: '127.0.0.1' });
    assert.equal(outcome.requiresTwoFactor, false);
    if (outcome.requiresTwoFactor) return;

    const live = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM public.refresh_tokens
          WHERE user_id = $1 AND revoked_at IS NULL`,
        [id],
      );
      return Number(rows[0]!.n);
    });
    assert.equal(live, 1);

    const refreshed = await fetch(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: `gptdoc_rt=${outcome.session.refreshToken}` },
    });
    assert.equal(refreshed.status, 200);
  });
});
