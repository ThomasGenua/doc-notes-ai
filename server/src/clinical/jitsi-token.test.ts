import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { jwtVerify } from 'jose';
import { clinicianRoomToken } from './jitsi-token.js';

const config = {
  domain: 'meet.clinic.example',
  appId: 'gptdoc',
  appSecret: 'a'.repeat(40),
  ttlSeconds: 7200,
};
const room = `gptdoc-${'0123456789abcdef'.repeat(2)}`;
const key = new TextEncoder().encode(config.appSecret);

describe('Jitsi clinician room token', () => {
  it('is signed with the app secret and carries the claims prosody verifies', async () => {
    const now = new Date('2026-11-16T15:00:00Z');
    const { token, expiresAt } = await clinicianRoomToken(config, room, { userId: 'u1', email: 'dr@clinic.example' }, now);
    const { payload, protectedHeader } = await jwtVerify(token, key, {
      issuer: 'gptdoc',
      audience: 'jitsi',
      currentDate: now,
    });
    assert.equal(protectedHeader.alg, 'HS256');
    assert.equal(payload.room, room);
    assert.equal(payload.sub, '*');
    assert.equal(payload.exp, Math.floor(now.getTime() / 1000) + 7200);
    assert.equal(expiresAt, '2026-11-16T17:00:00.000Z');
    assert.deepEqual(payload.context, {
      user: { id: 'u1', name: 'Clinician', email: 'dr@clinic.example', moderator: true, lobby_bypass: true },
    });
  });

  it('is refused by any other secret and after it expires', async () => {
    const now = new Date('2026-11-16T15:00:00Z');
    const { token } = await clinicianRoomToken(config, room, { userId: 'u1' }, now);
    await assert.rejects(jwtVerify(token, new TextEncoder().encode('b'.repeat(40))));
    await assert.rejects(jwtVerify(token, key, { currentDate: new Date('2026-11-16T17:00:01Z') }));
  });

  it('only scopes to generated room names, never a wildcard or a name derived from a patient', async () => {
    for (const bad of ['*', 'gptdoc-', 'smith-john-0900', `${room}/x`, room.toUpperCase()]) {
      await assert.rejects(clinicianRoomToken(config, bad, { userId: 'u1' }), /invalid room name/);
    }
  });
});

function parseConfig(env: Record<string, string>): string {
  const script = `
    try {
      const { config } = await import(${JSON.stringify(new URL('../config.ts', import.meta.url).href)});
      console.log('ok:' + (config.JITSI_DOMAIN ?? ''));
    } catch (err) { console.log('error:' + err.message); }
  `;
  return execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      DATABASE_URL: 'postgres://unused@localhost/unused',
      JWT_SIGNING_KEY: 'synthetic-jitsi-bridge-configuration-tests',
      ...env,
    },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 60_000,
  }).trim();
}

describe('Jitsi server configuration', () => {
  const full = { JITSI_DOMAIN: 'meet.clinic.example', JITSI_JWT_APP_ID: 'gptdoc', JITSI_JWT_APP_SECRET: 'a'.repeat(40) };

  it('accepts all three settings together, or none', () => {
    assert.equal(parseConfig(full), 'ok:meet.clinic.example');
    assert.equal(parseConfig({}), 'ok:');
  });

  it('refuses a partial configuration, a short secret and the public bridge', () => {
    assert.match(parseConfig({ JITSI_DOMAIN: 'meet.clinic.example' }), /must be set together/);
    assert.match(parseConfig({ ...full, JITSI_JWT_APP_SECRET: 'short' }), /at least 32 characters/);
    assert.match(parseConfig({ ...full, JITSI_DOMAIN: 'meet.jit.si' }), /public meet\.jit\.si/);
    assert.match(parseConfig({ ...full, JITSI_DOMAIN: 'https://meet.clinic.example/' }), /bare host name/);
  });
});
