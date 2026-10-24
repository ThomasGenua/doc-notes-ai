import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * The variables whose being wrong is invisible.
 *
 * config.ts opens by stating its own rule — validated at import "so a
 * misconfigured deployment fails on boot rather than on the first request that
 * happens to need the missing value" — and APP_URL was read straight out of
 * process.env in five places, each falling back to `http://localhost:5173`.
 *
 * That default is right for a checkout and catastrophic for a deployment,
 * because the failure it produces is not an error. A production server that
 * forgets APP_URL sends verification, password-reset and magic-link mail whose
 * links point at the recipient's own machine. The mail sends successfully, the
 * token in it is real, nothing is logged, and the first person to notice is a
 * clinician locked out of their account holding an email that goes nowhere.
 *
 * Each case boots config.ts in a child process, because the module validates
 * at import and there is no way to re-import it with different environment in
 * one process — the same reason totp-key.test.ts does.
 */

const here = dirname(fileURLToPath(import.meta.url));
const configModule = join(here, 'config.ts');

function boot(env: Record<string, string | undefined>): { ok: boolean; stderr: string } {
  try {
    execFileSync(
      process.execPath,
      ['--import', 'tsx', '-e', `import(${JSON.stringify(pathToFileURL(configModule).href)})`],
      {
        env: {
          PATH: process.env.PATH,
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

const PRODUCTION = {
  NODE_ENV: 'production',
  APP_URL: 'https://app.example.ca',
  API_URL: 'https://api.example.ca',
};

describe('URLs and secrets that fail silently', () => {
  it('boots a development checkout with none of them set', () => {
    // The defaults exist for this and must keep working. A local checkout has
    // no reason to know its own public URL.
    const { ok, stderr } = boot({});
    assert.equal(ok, true, stderr);
  });

  it('refuses to start in production without APP_URL', () => {
    // The one that matters. Without this the server starts, works, and mails
    // links to localhost.
    const { ok, stderr } = boot({ NODE_ENV: 'production', API_URL: PRODUCTION.API_URL });
    assert.equal(ok, false, 'a production server booted with no APP_URL');
    assert.match(stderr, /APP_URL/);
    assert.match(stderr, /localhost/, 'the message should say what goes wrong, not just that it did');
  });

  it('refuses to start in production without API_URL', () => {
    const { ok, stderr } = boot({ NODE_ENV: 'production', APP_URL: PRODUCTION.APP_URL });
    assert.equal(ok, false);
    assert.match(stderr, /API_URL/);
  });

  it('starts in production with both', () => {
    const { ok, stderr } = boot(PRODUCTION);
    assert.equal(ok, true, stderr);
  });

  it('refuses a URL that is not one', () => {
    // A value with a typo in the scheme would otherwise be concatenated into
    // a link and mailed. `app.example.ca/` is the shape somebody actually
    // types when they mean the host.
    const { ok, stderr } = boot({ ...PRODUCTION, APP_URL: 'app.example.ca' });
    assert.equal(ok, false);
    assert.match(stderr, /APP_URL/);
  });

  it('refuses a CRON_SECRET too short to be worth comparing', () => {
    // The routes fail closed without one, so absent is safe. Present and
    // guessable is the case that is not — a constant-time compare against
    // "changeme" is exactly as constant-time as against 32 bytes of entropy.
    const { ok, stderr } = boot({ CRON_SECRET: 'changeme' });
    assert.equal(ok, false);
    assert.match(stderr, /CRON_SECRET/);

    assert.equal(boot({ CRON_SECRET: 'x'.repeat(32) }).ok, true);
  });

  it('refuses a MAIL_FROM with no address in it', () => {
    // Resend rejects every message for this, one delivery failure at a time,
    // and nothing at boot says why.
    const { ok, stderr } = boot({ MAIL_FROM: 'GPTDoc' });
    assert.equal(ok, false);
    assert.match(stderr, /MAIL_FROM/);
  });

  it('accepts the Name <address> form the provider wants', () => {
    // Not validated as a bare email, because this is the format that works.
    const { ok, stderr } = boot({ MAIL_FROM: 'GPTDoc <no-reply@example.ca>' });
    assert.equal(ok, true, stderr);
  });

  it('leaves the development defaults alone when the variables are absent', () => {
    // Absent stays optional outside production: the point is to refuse a
    // deployment that guessed, not to make every checkout configure itself.
    assert.equal(boot({ NODE_ENV: 'development' }).ok, true);
    assert.equal(boot({ NODE_ENV: 'test' }).ok, true);
  });
});
