import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { base32Decode, base32Encode, generateSecret, hotp } from './totp.js';

/**
 * The authenticator secret and the codes computed from it.
 *
 * No database: pure functions. The end-to-end two-factor spec found the
 * secret was 20 characters, which is 100 bits once each character carries its
 * five — below the 128-bit floor of RFC 4226, section 4. These pin the length
 * and the encoding against the RFCs' own vectors, so a secret that looks fine
 * and is short cannot come back.
 */
describe('TOTP secrets', () => {
  it('generates 160 bits, as 32 base32 characters', () => {
    for (let i = 0; i < 50; i += 1) {
      const secret = generateSecret();
      assert.match(secret, /^[A-Z2-7]{32}$/);
      assert.equal(base32Decode(secret).length, 20);
    }
  });

  it('does not repeat itself', () => {
    const seen = new Set(Array.from({ length: 200 }, generateSecret));
    assert.equal(seen.size, 200);
  });

  it('encodes base32 as RFC 4648 does, and round-trips', () => {
    // RFC 4648 section 10, unpadded.
    const vectors: Array<[string, string]> = [
      ['', ''], ['f', 'MY'], ['fo', 'MZXQ'], ['foo', 'MZXW6'], ['foob', 'MZXW6YQ'],
      ['fooba', 'MZXW6YTB'], ['foobar', 'MZXW6YTBOI'],
    ];
    for (const [plain, encoded] of vectors) {
      assert.equal(base32Encode(Buffer.from(plain)), encoded, plain);
      assert.equal(base32Decode(encoded).toString(), plain, encoded);
    }
  });

  it('computes the RFC 6238 SHA-1 codes for its published secret', () => {
    // RFC 6238 appendix B: the ASCII secret "12345678901234567890", 30-second
    // steps. The RFC prints eight digits; the last six are this app's code.
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    const cases: Array<[number, string]> = [
      [59, '287082'], [1111111109, '081804'], [1111111111, '050471'],
      [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130'],
    ];
    for (const [seconds, code] of cases) {
      assert.equal(hotp(secret, BigInt(Math.floor(seconds / 30))), code, String(seconds));
    }
  });

  it('still verifies a secret enrolled in the old 20-character form', () => {
    // What an existing clinician's authenticator holds. Shorter than it should
    // have been, and still theirs: re-enrolling everyone is not this change.
    const legacy = '5DGBV4RFB5ACFCSI2JZ6';
    assert.equal(base32Decode(legacy).length, 12);
    assert.match(hotp(legacy, 1n), /^\d{6}$/);
  });
});
