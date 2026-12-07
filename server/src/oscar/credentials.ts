import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { config } from '../config.js';

export class OscarConfigurationError extends Error {
  readonly status = 503;
  readonly code = 'oscar_credentials_not_configured';
}

function key(): Buffer {
  if (!config.OSCAR_CREDENTIAL_ENCRYPTION_KEY) {
    throw new OscarConfigurationError(
      'OSCAR credential encryption is not configured. Contact the platform administrator.',
    );
  }
  const decoded = Buffer.from(config.OSCAR_CREDENTIAL_ENCRYPTION_KEY, 'base64');
  if (decoded.length !== 32) {
    throw new OscarConfigurationError(
      'OSCAR credential encryption is misconfigured. Contact the platform administrator.',
    );
  }
  return decoded;
}

/** AES-256-GCM with a purpose-bound AAD value to prevent ciphertext swapping. */
export function encryptOscarCredential(plaintext: string, purpose: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(purpose, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ciphertext.toString('base64url')].join('.');
}

export function decryptOscarCredential(stored: string, purpose: string): string {
  const [version, ivValue, tagValue, ciphertextValue] = stored.split('.');
  if (version !== 'v1' || !ivValue || !tagValue || !ciphertextValue) {
    throw new Error('Malformed encrypted OSCAR credential');
  }
  const iv = decodeCanonicalBase64Url(ivValue);
  const tag = decodeCanonicalBase64Url(tagValue);
  const ciphertext = decodeCanonicalBase64Url(ciphertextValue);
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error('Malformed encrypted OSCAR credential');
  }
  const decipher = createDecipheriv('aes-256-gcm', key(), iv, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(purpose, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString('utf8');
}

/**
 * Node's base64url decoder deliberately accepts non-canonical trailing bits.
 * That is useful for forgiving file formats, but unsafe for opaque security
 * tokens: two different strings can decode to the same authenticated bytes.
 * Re-encoding makes the serialized token itself unique, so changing even a
 * padding-only final character is rejected as tampering.
 */
function decodeCanonicalBase64Url(value: string): Buffer {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error('Malformed encrypted OSCAR credential');
  }
  const decoded = Buffer.from(value, 'base64url');
  if (decoded.toString('base64url') !== value) {
    throw new Error('Non-canonical encrypted OSCAR credential');
  }
  return decoded;
}

/** Keyed equality token for low-entropy OSCAR numeric identifiers. */
export function hashOscarReference(reference: string, purpose: string): string {
  return createHmac('sha256', key()).update(`${purpose}\0${reference}`).digest('hex');
}
