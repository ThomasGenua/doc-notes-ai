import bcrypt from 'bcryptjs';

/**
 * GoTrue (previous hosted database platform Auth) stores bcrypt hashes in auth.users.encrypted_password,
 * emitted with the `$2a$` prefix. bcryptjs verifies `$2a$`, `$2b$` and `$2y$`
 * against the same algorithm, so hashes migrated by
 * 20260729120000_application-owned-auth.sql verify here unchanged.
 *
 * That compatibility is the assumption the whole cutover rests on: if it does
 * not hold, every clinician has to reset their password on switchover. Verify
 * it against a real production hash before building anything else on top —
 * see password.test.ts.
 */

const COST = 12;

export async function hashPassword(plaintext: string): Promise<string> {
  return bcrypt.hash(plaintext, COST);
}

export async function verifyPassword(
  plaintext: string,
  storedHash: string | null,
): Promise<boolean> {
  // Legacy accounts may have no password. Comparing against a dummy hash
  // rather than returning early keeps the response time indistinguishable from
  // a wrong password, so the endpoint does not disclose which accounts are
  // password-less.
  if (!storedHash) {
    await bcrypt.compare(plaintext, DUMMY_HASH);
    return false;
  }

  try {
    return await bcrypt.compare(plaintext, storedHash);
  } catch {
    // Malformed hash in the database — treat as a failed login rather than a
    // 500, but it is worth alerting on.
    return false;
  }
}

/**
 * Also used by the login route when the email does not exist at all, so that
 * "no such user" and "wrong password" take the same time and are
 * indistinguishable to an enumeration attempt.
 */
export const DUMMY_HASH =
  // nosemgrep: generic.secrets.security.detected-bcrypt-hash.detected-bcrypt-hash -- dummy hash of nothing, used only to burn the same time as a real compare
  '$2a$12$C6UzMDM.H6dfI/f/IKcEe.aQvKQMHRsL1WuGqTFvVLm3P8mDVeeSy';

export async function burnCycles(plaintext: string): Promise<void> {
  await bcrypt.compare(plaintext, DUMMY_HASH);
}

/**
 * A hash is due for rehashing when it was produced with a lower cost than we
 * now use — including every hash inherited from GoTrue, whose default cost is
 * 10. Rehash opportunistically on successful login, where the plaintext is
 * already in hand.
 */
export function needsRehash(storedHash: string): boolean {
  const parts = storedHash.split('$');
  const cost = Number(parts[2]);
  return !Number.isFinite(cost) || cost < COST;
}
