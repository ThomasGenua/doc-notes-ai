import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// Import-time settings are exercised in clean processes; no database or mail
// provider is contacted and no developer credentials enter the child env.
function inspect(env: Record<string, string> = {}) {
  const script = `
    const { config } = await import(${JSON.stringify(new URL('./config.ts', import.meta.url).href)});
    const { mailDeliveryConfigured, ADMIN_VERIFICATION_RECIPIENTS, templates } = await import(${JSON.stringify(new URL('./email/mailer.ts', import.meta.url).href)});
    const notice = templates.doctorVerificationSubmitted({ accountEmail: 'doctor@example.ca', submittedAt: '2026-10-26', licence: 'do-not-email-this-licence' });
    const suspension = templates.accountSuspended({ accountEmail: 'doctor@example.ca', reason: 'Security review' });
    console.log(JSON.stringify({ liveMode: config.OSCAR_LIVE_MODE_ENABLED, testMode: config.OSCAR_TEST_MODE_ENABLED, mailReady: mailDeliveryConfigured(), recipients: ADMIN_VERIFICATION_RECIPIENTS, notice, suspension }));
  `;
  return JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      DATABASE_URL: 'postgres://unused@localhost/unused',
      JWT_SIGNING_KEY: 'synthetic-build-readiness-config-tests',
      ...env,
    },
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000,
  }));
}

describe('optional integration configuration', () => {
  it('defaults to disabled OSCAR modes, no mail delivery and no administrator recipients', () => {
    const state = inspect();
    assert.equal(state.liveMode, false);
    assert.equal(state.testMode, false);
    assert.equal(state.mailReady, false);
    assert.deepEqual(state.recipients, []);
  });

  it('accepts explicit test mode and a canonical 32-byte key', () => {
    assert.equal(inspect({ OSCAR_TEST_MODE_ENABLED: 'true', OSCAR_CREDENTIAL_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') }).testMode, true);
    assert.equal(inspect({ OSCAR_LIVE_MODE_ENABLED: 'true' }).liveMode, true);
  });

  it('rejects malformed keys, flags and non-web callbacks at boot', () => {
    const invalid: Record<string, string>[] = [
      { OSCAR_CREDENTIAL_ENCRYPTION_KEY: 'too-short' },
      { OSCAR_CREDENTIAL_ENCRYPTION_KEY: `${Buffer.alloc(32).toString('base64')}!` },
      { OSCAR_TEST_MODE_ENABLED: 'yes' },
      { OSCAR_LIVE_MODE_ENABLED: 'yes' },
      { OSCAR_CALLBACK_URL: 'javascript:alert(1)' },
      { ADMIN_VERIFICATION_RECIPIENTS: 'not-an-email' },
    ];
    for (const env of invalid) assert.throws(() => inspect(env));
  });

  it('deduplicates configured recipients and keeps credential details out of mail', () => {
    const state = inspect({ ADMIN_VERIFICATION_RECIPIENTS: ' admin@example.ca, ,admin@example.ca,second@example.ca ', APP_URL: 'https://clinic.example.ca/' });
    assert.deepEqual(state.recipients, ['admin@example.ca', 'second@example.ca']);
    assert.match(state.notice.text, /https:\/\/clinic.example.ca\/admin/);
    assert.doesNotMatch(state.notice.text, /do-not-email-this-licence/);
    assert.match(state.suspension.text, /Security review/);
  });

  it('permits local capture but never calls production capture real delivery', () => {
    assert.equal(inspect({ NODE_ENV: 'test', MAIL_CAPTURE_DIR: 'unused-capture' }).mailReady, true);
    assert.equal(inspect({ NODE_ENV: 'production', APP_URL: 'https://app.example.ca', API_URL: 'https://api.example.ca', MAIL_CAPTURE_DIR: 'unused-capture' }).mailReady, false);
    assert.equal(inspect({ RESEND_API_KEY: 'stub-not-used' }).mailReady, true);
    assert.equal(inspect({ RESEND_API_KEY: '   ' }).mailReady, false);
  });
});
