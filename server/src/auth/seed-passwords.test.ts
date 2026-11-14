import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoPassword, emailFromEnvironment, passwordFromEnvironment } from './seed-passwords.js';

test('a seeded password comes from the environment, and a missing or short one stops the script', () => {
  assert.equal(passwordFromEnvironment('ADMIN_PASSWORD', { ADMIN_PASSWORD: 'correct horse battery' }), 'correct horse battery');
  for (const env of [{}, { ADMIN_PASSWORD: '' }, { ADMIN_PASSWORD: 'short-one' }]) {
    assert.throws(() => passwordFromEnvironment('ADMIN_PASSWORD', env), /Set ADMIN_PASSWORD to a password of at least 12 characters/);
  }
});

test('a seeded email comes from the environment, and a missing one stops the script', () => {
  assert.equal(emailFromEnvironment('ADMIN_EMAIL', { ADMIN_EMAIL: ' Admin@Example.test ' }), 'admin@example.test');
  for (const env of [{}, { ADMIN_EMAIL: '' }, { ADMIN_EMAIL: 'not-an-address' }]) {
    assert.throws(() => emailFromEnvironment('ADMIN_EMAIL', env), /Set ADMIN_EMAIL/);
  }
});

test('a demonstration password is the one supplied, or random each time: never a default', () => {
  assert.equal(demoPassword('DEMO_PASSWORD', { DEMO_PASSWORD: 'a supplied demo password' }), 'a supplied demo password');
  assert.throws(() => demoPassword('DEMO_PASSWORD', { DEMO_PASSWORD: 'short' }), /at least 12 characters/);
  const first = demoPassword('DEMO_PASSWORD', {}), second = demoPassword('DEMO_PASSWORD', {});
  assert.ok(first.length >= 24);
  assert.notEqual(first, second);
});

test('no seed script carries a password of its own', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  const directory = new URL('../../scripts/', import.meta.url);
  for (const name of await readdir(directory)) {
    if (!/^(seed-launch-accounts|purge-and-seed-launch|seed-demo)\.ts$/.test(name)) continue;
    const source = await readFile(new URL(name, directory), 'utf8');
    // A quoted literal assigned to, or defaulting, a password is what this forbids.
    assert.doesNotMatch(source, /password\w*\s*=\s*(?:process\.env\.\w+\s*\?\?\s*)?['"`]/i, name);
  }
});
