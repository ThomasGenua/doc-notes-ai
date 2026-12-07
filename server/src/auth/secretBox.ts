import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM at-rest encryption for the TOTP shared secret.
 *
 * The previous hosted database platform original stored `profiles.two_factor_secret` in plaintext — a
 * real weakness, since that column is a long-lived credential rather than a
 * one-time value: reading it once from a backup or a compromised replica is
 * enough to generate valid codes indefinitely. This encrypts it with a key
 * that lives only in the server's environment, never in the database.
 *
 * Backup codes are NOT covered here — they remain the plaintext array format
 * the original used, to avoid orphaning already-issued codes during the
 * migration. Hashing them (as refresh and one-time tokens already are) is a
 * reasonable follow-up, but it invalidates every outstanding backup code, so
 * it is left as a deliberate, separate decision rather than made silently here.
 */

const KEY_ENV = 'TOTP_ENCRYPTION_KEY';

function loadKey(): Buffer {
  const raw = process.env[KEY_ENV];
  if (!raw) {
    throw new Error(
      `${KEY_ENV} is not set. Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`,
    );
  }
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new Error(`${KEY_ENV} must decode to 32 bytes (got ${key.length})`);
  }
  return key;
}

export function encryptSecret(plaintext: string): string {
  const key = loadKey();
  const iv = randomBytes(12); // GCM standard nonce size
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  // iv.authTag.ciphertext, each base64url — one column, no schema change.
  return [iv, authTag, ciphertext].map((b) => b.toString('base64url')).join('.');
}

export function decryptSecret(stored: string): string {
  const key = loadKey();
  const parts = stored.split('.');
  if (parts.length !== 3) throw new Error('Malformed encrypted secret');

  const [ivB64, tagB64, ctB64] = parts as [string, string, string];
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(ctB64, 'base64url');

  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
