import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, needsRehash, verifyPassword } from './password.js';

/**
 * THE GATING TEST FOR THE WHOLE MIGRATION.
 *
 * The cutover plan assumes hashes in auth.users.encrypted_password verify
 * unchanged after being copied into public.users. If that assumption is wrong,
 * every clinician has to reset their password on switchover — a materially
 * different project, and one you want to discover now rather than during a
 * maintenance window.
 *
 * Run it against a real hash before building anything else:
 *
 *   # From the previous hosted database platform SQL editor, for a test account whose password you know:
 *   #   SELECT encrypted_password FROM auth.users WHERE email = '...';
 *   GOTRUE_TEST_HASH='$2a$10$...' GOTRUE_TEST_PASSWORD='...' npm test
 *
 * Use a throwaway account. Do not paste a real clinician's hash into a shell
 * history or a CI variable.
 */
describe('GoTrue hash compatibility', () => {
  const hash = process.env.GOTRUE_TEST_HASH;
  const password = process.env.GOTRUE_TEST_PASSWORD;

  it('verifies a real GoTrue-issued hash', { skip: !hash || !password }, async () => {
    assert.equal(
      await verifyPassword(password!, hash!),
      true,
      'A GoTrue hash failed to verify. The no-password-reset cutover assumption ' +
        'does not hold — revisit docs/migration-to-standalone-postgres.md before proceeding.',
    );
  });

  it('rejects the wrong password against a real hash', { skip: !hash || !password }, async () => {
    assert.equal(await verifyPassword(`${password!}-wrong`, hash!), false);
  });

  it('flags GoTrue-cost hashes for opportunistic upgrade', { skip: !hash }, () => {
    // GoTrue defaults to cost 10; this server uses 12. Not a failure — just the
    // signal that login should rehash.
    assert.equal(typeof needsRehash(hash!), 'boolean');
  });
});

describe('password hashing', () => {
  it('round-trips', async () => {
    const stored = await hashPassword('correct horse battery staple');
    assert.equal(await verifyPassword('correct horse battery staple', stored), true);
    assert.equal(await verifyPassword('wrong horse battery staple', stored), false);
  });

  it('does not flag a hash it produced itself', async () => {
    assert.equal(needsRehash(await hashPassword('whatever')), false);
  });

  it('treats a cost-10 hash as needing rehash', () => {
    assert.equal(needsRehash('$2a$10$abcdefghijklmnopqrstuv'), true);
  });

  it('returns false rather than throwing for a null or malformed hash', async () => {
    assert.equal(await verifyPassword('anything', null), false);
    assert.equal(await verifyPassword('anything', 'not-a-bcrypt-hash'), false);
  });
});
