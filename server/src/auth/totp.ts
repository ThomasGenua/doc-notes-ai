import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * RFC 6238 TOTP, ported from two-factor-auth/index.ts's Web Crypto
 * implementation to Node's `crypto` module. Same algorithm (HMAC-SHA1,
 * 30-second step, 6 digits, ±1 step window), so an authenticator app enrolled
 * under the old edge function verifies unchanged against a secret carried over
 * by the phase-1 migration — nobody re-scans a QR code because of this
 * rewrite.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/**
 * A fresh shared secret: 160 random bits, base32-encoded to 32 characters.
 *
 * 160 bits is the RFC 4226 recommendation (section 4 requires at least 128).
 * This used to draw 20 random bytes and keep one base32 character per byte —
 * `byte % 32` — which throws away three bits of each: a 20-character secret
 * holding 100 bits, below the RFC's floor, while the comment beside it said
 * 160. Secrets already enrolled that way still decode and verify exactly as
 * before; only new enrolments get the full length.
 */
export function generateSecret(): string {
  return base32Encode(randomBytes(20));
}

/** RFC 4648 base32, unpadded (authenticator apps expect no '='). */
export function base32Encode(bytes: Uint8Array): string {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = ((buffer << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[(buffer >> bits) & 31];
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

export function base32Decode(base32: string): Buffer {
  const cleaned = base32.toUpperCase().replace(/=+$/, '');
  const bytes: number[] = [];
  let buffer = 0;
  let bitsInBuffer = 0;

  for (const char of cleaned) {
    const value = BASE32_ALPHABET.indexOf(char);
    if (value === -1) continue;
    buffer = (buffer << 5) | value;
    bitsInBuffer += 5;
    if (bitsInBuffer >= 8) {
      bitsInBuffer -= 8;
      bytes.push((buffer >> bitsInBuffer) & 0xff);
    }
  }

  return Buffer.from(bytes);
}

export function hotp(secret: string, counter: bigint): string {
  const key = base32Decode(secret);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(counter);

  const hmac = createHmac('sha1', key).update(counterBuffer).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const code =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);

  return String(code % 1_000_000).padStart(6, '0');
}

export const TOTP_STEP_SECONDS = 30;

/** The code for the current time step, or one `stepOffset` steps away (tests). */
export function currentCode(secret: string, stepOffset = 0, now = Date.now()): string {
  const counter = BigInt(Math.floor(now / 1000 / TOTP_STEP_SECONDS) + stepOffset);
  return hotp(secret, counter);
}

/**
 * The time-step counters, oldest first, whose code is `code`.
 *
 * The window is the current step and one on either side, the standard
 * tolerance for clock drift between the server and the user's phone. This says
 * only that the code is a real one; whether it may be used is decided by
 * acceptTotp (auth/totp-replay.ts), which refuses a step at or before the last
 * one accepted. Nothing should treat a match here as authentication.
 */
export function matchingSteps(secret: string, code: string, windowSteps = 1, now = Date.now()): bigint[] {
  if (!/^\d{6}$/.test(code)) return [];

  const currentCounter = BigInt(Math.floor(now / 1000 / TOTP_STEP_SECONDS));
  const codeBuf = Buffer.from(code);
  const matches: bigint[] = [];

  for (let i = -windowSteps; i <= windowSteps; i++) {
    const counter = currentCounter + BigInt(i);
    const expected = Buffer.from(hotp(secret, counter));
    if (expected.length === codeBuf.length && timingSafeEqual(expected, codeBuf)) matches.push(counter);
  }
  return matches;
}

export function otpauthUrl(secret: string, accountEmail: string, issuer = 'GPTDoc'): string {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(accountEmail)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export function generateBackupCodes(count = 10): string[] {
  return Array.from({ length: count }, () => {
    const code = randomBytes(4).toString('hex').toUpperCase();
    return `${code.slice(0, 4)}-${code.slice(4, 8)}`;
  });
}

export function normalizeBackupCode(input: string): string {
  const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return `${cleaned.slice(0, 4)}-${cleaned.slice(4, 8)}`;
}
