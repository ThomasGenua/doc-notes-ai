import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../../../', import.meta.url));
function invoke(args: string[]) {
  return spawnSync(process.execPath, ['--import', 'tsx', 'scripts/eval-notes.ts', ...args], {
    cwd, encoding: 'utf8', timeout: 20_000, windowsHide: true,
    env: { ...process.env, AI_GATEWAY_URL: 'http://127.0.0.1:1/never-call', AI_GATEWAY_API_KEY: 'synthetic-cli-secret-never-print' },
  });
}

test('default CLI is offline preflight even when gateway credentials are present', () => {
  const result = invoke([]);
  assert.equal(result.error, undefined);
  assert.ok(result.status === 0 || result.status === 2); // clean vs dirty checkout
  const report = JSON.parse(result.stdout);
  assert.equal(report.mode, 'preflight_only');
  assert.equal(report.providerCallsMade, 0);
  assert.equal(report.clinicalReleaseReady, false);
  assert.equal(report.manifest.caseIds.length, 15);
  assert.ok(!`${result.stdout}${result.stderr}`.includes('synthetic-cli-secret'));
});

test('paid mode requires an output path and invalid combinations fail without leaking arguments', () => {
  for (const args of [['--run-synthetic'], ['--preflight', '--run-synthetic'], ['--unknown', 'sensitive-value']]) {
    const result = invoke(args);
    assert.equal(result.error, undefined);
    assert.equal(result.status, 2);
    assert.ok(!`${result.stdout}${result.stderr}`.includes('sensitive-value'));
    assert.ok(!`${result.stdout}${result.stderr}`.includes('synthetic-cli-secret'));
  }
});
