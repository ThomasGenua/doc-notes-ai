import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * The TOTP encryption key is checked when the server boots, not when somebody
 * tries to use it.
 *
 * config.ts's own opening comment states the rule — "validated at import time
 * so a misconfigured deployment fails on boot rather than on the first request
 * that happens to need the missing value" — and this key was the one value
 * that escaped it. auth/secretBox.ts read it straight from process.env and
 * checked the length only inside encryptSecret/decryptSecret, so a wrong key
 * booted fine and produced a 500 for the first clinician to enable two-factor,
 * at the exact moment they were trying to secure their own account.
 *
 * That is not hypothetical. CI ran with a key that decodes to 36 bytes for
 * weeks. Nothing noticed until the Database job got far enough to run the 2FA
 * suites, which then failed with `Cannot read properties of undefined` from
 * deep inside base32Decode — a stack trace that names neither the key nor the
 * configuration.
 *
 * Each case boots config.ts in a child process, because the module validates
 * at import and there is no way to re-import it with different environment
 * inside one process.
 */

const here = dirname(fileURLToPath(import.meta.url));
const configModule = join(here, '..', 'config.ts');

/** Loads config.ts under `env`, returning stderr and whether it exited 0. */
function boot(env: Record<string, string | undefined>): { ok: boolean; stderr: string } {
  try {
    execFileSync(
      process.execPath,
      ['--import', 'tsx', '-e', `import(${JSON.stringify(pathToFileURL(configModule).href)})`],
      {
        env: {
          PATH: process.env.PATH,
          // The minimum a boot needs. Anything absent here that config
          // requires would fail every case and prove nothing about the key.
          DATABASE_URL: 'postgres://user:pw@localhost:5432/db',
          JWT_SIGNING_KEY: 'a-signing-key-that-is-at-least-32-bytes-long',
          ...env,
        },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    return { ok: true, stderr: '' };
  } catch (error) {
    const e = error as { stderr?: string; message?: string };
    return { ok: false, stderr: String(e.stderr ?? e.message ?? '') };
  }
}

/** 32 bytes exactly, which is what AES-256 needs. */
const VALID = Buffer.from('a'.repeat(32), 'utf8').toString('base64');

describe('TOTP_ENCRYPTION_KEY validation', () => {
  it('accepts a key that decodes to exactly 32 bytes', () => {
    const { ok, stderr } = boot({ TOTP_ENCRYPTION_KEY: VALID });
    assert.equal(ok, true, stderr);
  });

  it('refuses to boot on the key CI actually ran with for weeks', () => {
    // Decodes to 36 bytes. Previously accepted at boot and fatal at use.
    const { ok, stderr } = boot({
      TOTP_ENCRYPTION_KEY: 'ci-totp-encryption-key-for-tests-only-0123456789',
    });
    assert.equal(ok, false, 'a 36-byte key must not boot');
    assert.match(stderr, /TOTP_ENCRYPTION_KEY/);
    assert.match(stderr, /32 bytes/);
    // The message names the length it got, so the fix is obvious from the log
    // rather than requiring somebody to decode the key by hand.
    assert.match(stderr, /got 36/);
  });

  it('refuses a key that is too short as well as too long', () => {
    const short = Buffer.from('a'.repeat(16), 'utf8').toString('base64');
    const { ok, stderr } = boot({ TOTP_ENCRYPTION_KEY: short });
    assert.equal(ok, false);
    assert.match(stderr, /got 16/);
  });

  it('tells the reader how to generate a correct one', () => {
    // A validation error that says only "invalid" costs whoever reads it a
    // search. This one is copy-pasteable.
    const { stderr } = boot({ TOTP_ENCRYPTION_KEY: 'nonsense' });
    assert.match(stderr, /randomBytes\(32\)/);
  });

  it('still boots with no key at all', () => {
    // Deliberate. A deployment that never offers two-factor has nothing to
    // encrypt, and refusing to start would be a breaking change for it. The
    // absent case already fails loudly at use, with a message that says the
    // variable is not set — the dangerous case is a key somebody believed was
    // right, which is now caught here instead.
    const { ok, stderr } = boot({ TOTP_ENCRYPTION_KEY: undefined });
    assert.equal(ok, true, stderr);
  });
});
