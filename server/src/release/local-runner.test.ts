import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, type TestContext } from 'node:test';
import { evaluateLocalChecks, evaluatePilotReadiness, LOCAL_CHECK_IDS, localCheckReportSchema } from './pilot-readiness.js';
import { hashEvidenceFile } from './evidence-files.js';

const scripts = fileURLToPath(new URL('../../../scripts/', import.meta.url));
const helper = join(scripts, 'pre-merge-evidence.mjs');
const build = 'a'.repeat(40), runId = 'b'.repeat(16);
const shellPath = (value: string) => value.replaceAll('\\', '/');
const quote = (value: string) => `'${shellPath(value).replaceAll("'", "'\\''")}'`;
const bash = process.env.PILOT_TEST_BASH ?? 'bash';
const hasBash = spawnSync(bash, ['--version'], { stdio: 'ignore' }).status === 0;
async function scratch(t: TestContext) {
  const path = await mkdtemp(join(tmpdir(), 'gptdoc-runner-test-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}
const record = (file: string, ...args: string[]) => execFileSync(process.execPath, [helper, file, ...args], { stdio: 'pipe' });

test('the journal preserves missing/interrupted checks and cannot overwrite a finalized run', async t => {
  const path = await scratch(t), file = join(path, 'local-checks.json');
  await mkdir(join(path, 'logs'));
  record(file, 'init', build, runId);
  let result = localCheckReportSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  assert.deepEqual(result.checks.map(row => row.id), LOCAL_CHECK_IDS);
  record(file, 'start', 'lint');
  await writeFile(join(path, 'logs', 'lint.log'), '');
  record(file, 'finish', 'lint', '0');
  record(file, 'start', 'test');
  record(file, 'complete');
  result = localCheckReportSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  assert.equal(result.outcome, 'failed');
  assert.equal(result.checks.find(row => row.id === 'test')?.reason, 'interrupted');
  assert.equal(result.checks.find(row => row.id === 'e2e-shipped')?.status, 'not_run');
  assert.equal(evaluateLocalChecks(result, build).status, 'failed');
  const summary = record(file, 'summary').toString();
  assert.match(summary, /^ {2}test +failed \(interrupted\)$/m);
  // Everything except the two checks this run touched: lint finished, test was
  // interrupted. Computed, not written down: adding a check to the inventory
  // broke this assertion once (extension-package) with a hard-coded count.
  assert.match(summary, new RegExp(`^ {2}${LOCAL_CHECK_IDS.length - 2} checks not run$`, 'm'));
  assert.match(summary, /^Not covered locally: container-images, native-ocr, deno, codeql, hosted-ci$/m);
  assert.match(summary, /^Outcome: failed$/m);
  const before = await readFile(file, 'utf8');
  assert.throws(() => record(file, 'finish', 'lint', '0'));
  assert.throws(() => record(file, 'init', build, runId));
  assert.equal(await readFile(file, 'utf8'), before);
});

test('unknown checks, invalid transitions and missing logs are explicit journal errors', async t => {
  const path = await scratch(t), file = join(path, 'local-checks.json');
  record(file, 'init', build, runId);
  assert.throws(() => record(file, 'start', '../untrusted'));
  assert.throws(() => record(file, 'finish', 'lint', '0'));
  record(file, 'start', 'lint');
  assert.throws(() => record(file, 'finish', 'lint', '0'));
  assert.throws(() => record(file, 'summary'));
  record(file, 'complete');
  assert.equal(localCheckReportSchema.parse(JSON.parse(await readFile(file, 'utf8'))).outcome, 'failed');
});

test('the storage helper refuses non-local endpoints without importing SDKs or logging credentials', t => {
  const result = spawnSync(process.execPath, [
    join(scripts, 'pre-merge-storage.mjs'), 'create', 'nonexistent-checkout', `gptdoc-check-${runId}`,
  ], {
    encoding: 'utf8',
    env: {
      ...process.env, CHECK_STORAGE_ENDPOINT: 'https://do-not-contact.invalid',
      CHECK_STORAGE_ACCESS_KEY: 'private-fixture-key', CHECK_STORAGE_SECRET_KEY: 'private-fixture-secret',
    },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Disposable local object-storage operation failed/);
  assert.ok(!result.stderr.includes('private-fixture'));
  assert.ok(!result.stderr.includes('do-not-contact'));
});

async function fixture(t: TestContext) {
  const path = await scratch(t), root = join(path, 'repo'), bin = join(path, 'bin'), home = join(path, 'home');
  await mkdir(join(root, 'scripts'), { recursive: true });
  await mkdir(join(root, 'server'));
  await mkdir(bin); await mkdir(home);
  for (const name of ['pre-merge-check.sh', 'pre-merge-evidence.mjs', 'pre-merge-storage.mjs', 'preserve-browser-artifacts.mjs', 'e2e-shipped.sh']) {
    await copyFile(join(scripts, name), join(root, 'scripts', name));
  }
  await writeFile(join(root, 'scripts', 'lint-debt.mjs'), 'console.log("Synthetic command fixture, not a lint-debt check");\n');
  await writeFile(join(root, 'server', 'fixture.txt'), 'Synthetic command harness only');
  const executable = async (name: string, text: string) => writeFile(join(bin, name), `#!/usr/bin/env bash\n${text}\n`, { mode: 0o755 });
  await executable('node', `
if [[ "\${1:-}" == *pre-merge-storage.mjs ]]; then
  printf '%s %s\\n' "$2" "$4" >> "$HOME/storage.txt"
  exit 0
fi
exec ${quote(process.execPath)} "$@"`);
  await executable('npm', `
if [[ -v RESEND_API_KEY || -v AWS_SESSION_TOKEN || -v PRIVATE_PROVIDER_KEY ]]; then exit 90; fi
if [[ -n "\${AI_GATEWAY_URL:-}" && "$AI_GATEWAY_URL" != http://127.0.0.1:8788/v1/chat/completions ]]; then exit 91; fi
if [[ -n "\${DATABASE_URL:-}" && "$DATABASE_URL" != postgres://gptdoc_api_* ]]; then exit 92; fi
printf '%s\\n' "$*" >> "$HOME/npm.txt"
printf '%s ca=%s proxy=%s\\n' "$*" "\${NODE_EXTRA_CA_CERTS:-}" "\${HTTPS_PROXY:-}" >> "$HOME/npm-network.txt"
printf '%s drafts=%s ack=%s\\n' "$*" "\${AI_CARE_DRAFTS_ENABLED:-}" "\${AI_DATA_BOUNDARY_ACKNOWLEDGED:-}" >> "$HOME/npm-drafts.txt"
if [[ -f "$HOME/fail-build" && "$*" == "run build" ]]; then exit 9; fi
echo 'Synthetic command fixture, not a real application check'`);
  await executable('psql', `
previous=""
for argument in "$@"; do
  if [[ "$previous" == -c ]]; then
    printf '%s\\n' "$argument" >> "$HOME/sql.txt"
    if [[ -f "$HOME/fail-grants" && "$argument" == GRANT* ]]; then exit 9; fi
  fi
  previous="$argument"
done`);
  if (process.platform === 'win32') {
    // Git Bash has no setsid. This command-only harness never interrupts a
    // child; production refuses that missing prerequisite instead of using it.
    await executable('setsid', 'exec "$@"');
  }
  execFileSync('git', ['init', '--quiet', root]);
  execFileSync('git', ['-C', root, 'add', '.']);
  execFileSync('git', ['-C', root, '-c', 'user.name=Test fixture', '-c', 'user.email=fixture@example.test',
    'commit', '--quiet', '-m', 'Synthetic runner fixture\n\nCo-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>']);
  const candidate = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const environment: NodeJS.ProcessEnv = {
    ...process.env, PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, HOME: shellPath(home),
    CHECK_DISPOSABLE_LOCAL: 'true', PGHOST: '127.0.0.1', PGPORT: '5432', PGPASSWORD: 'synthetic-admin',
    CHECK_STORAGE_ENDPOINT: 'http://127.0.0.1:9900', CHECK_STORAGE_ACCESS_KEY: 'synthetic-key',
    CHECK_STORAGE_SECRET_KEY: 'synthetic-key', RESEND_API_KEY: 'must-not-inherit',
    AWS_SESSION_TOKEN: 'must-not-inherit', PRIVATE_PROVIDER_KEY: 'must-not-inherit',
    AI_GATEWAY_URL: 'https://must-not-contact.invalid', DATABASE_URL: 'postgres://must-not-contact.invalid/production',
    NODE_EXTRA_CA_CERTS: '/synthetic/proxy-ca.pem', HTTPS_PROXY: 'http://proxy.invalid:3128',
  };
  const run = async (name: string, args: string[] = [], env = environment) => {
    const output = join(path, name);
    const result = spawnSync(bash, [shellPath(join(root, 'scripts', 'pre-merge-check.sh')), candidate, ...args, '--output', shellPath(output)], {
      cwd: root, env, encoding: 'utf8', timeout: 120_000,
    });
    assert.equal(result.error, undefined, result.stderr);
    const evidence = localCheckReportSchema.parse(JSON.parse(await readFile(join(output, 'local-checks.json'), 'utf8')));
    return { result, evidence, output };
  };
  return { path, root, home, candidate, environment, run };
}

test('Bash command harness records complete checks, isolates credentials and cleans only its owned resources', {
  skip: !hasBash,
}, async t => {
  const setup = await fixture(t);
  const { result, evidence, output } = await setup.run('complete');
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.equal(evaluateLocalChecks(evidence, setup.candidate).status, 'passed');
  assert.deepEqual(evidence.checks.map(row => row.id), LOCAL_CHECK_IDS);
  const summary = await readFile(join(output, 'summary.txt'), 'utf8');
  assert.match(summary, /^Outcome: passed$/m);
  assert.ok(!summary.includes('Not passed'));
  const file = await hashEvidenceFile(output, 'local-checks.json');
  const combined = await evaluatePilotReadiness({
    schemaVersion: 1, stage: 'pre-live', candidate: setup.candidate,
    environmentId: 'fixture', cohortId: 'fixture',
    artifacts: { localChecks: { path: 'local-checks.json', sha256: file.sha256 } }, attestations: [],
  }, { directory: output, candidate: setup.candidate });
  assert.equal(combined.gates.find(row => row.id === 'local-software')?.status, 'passed');
  assert.equal(combined.outcome, 'blocked');
  const sql = await readFile(join(setup.home, 'sql.txt'), 'utf8');
  const drops = sql.split('\n').filter(line => line.startsWith('DROP'));
  assert.equal(drops.length, 4);
  assert.ok(drops.every(line => line.includes(evidence.runId)));
  assert.ok(!sql.includes('DROP DATABASE IF EXISTS'));
  const storage = await readFile(join(setup.home, 'storage.txt'), 'utf8');
  assert.equal(storage.trim().split('\n').length, 3);
  assert.ok(storage.split('\n').filter(Boolean).every(line => line.endsWith(`gptdoc-check-${evidence.runId}`)));
  for (const step of ['e2e-shipped', 'e2e-full', 'final']) {
    assert.deepEqual(JSON.parse(await readFile(join(output, 'artifacts', step, 'manifest.json'), 'utf8')), { files: [], totalBytes: 0 });
  }
  await assert.rejects(readFile(join(output, 'tree', 'server', 'fixture.txt')));
  assert.ok(!JSON.stringify(evidence).includes('must-not-inherit'));
  // Behind a proxy that inspects TLS the installs need its certificate and
  // address; the steps that test still get neither.
  const network = (await readFile(join(setup.home, 'npm-network.txt'), 'utf8')).trim().split('\n');
  const installs = network.filter(line => line.startsWith('ci '));
  assert.equal(installs.length, 2);
  assert.ok(installs.every(line => line.endsWith(' ca=/synthetic/proxy-ca.pem proxy=http://proxy.invalid:3128')), installs.join('\n'));
  const others = network.filter(line => !line.startsWith('ci '));
  assert.ok(others.length > 0);
  assert.ok(others.every(line => line.endsWith(' ca= proxy=')), others.join('\n'));
  // Draft suggestions stay off, as shipped, except in the one browser pass for
  // the specs that turn them on, which runs on freshly seeded data.
  const drafts = (await readFile(join(setup.home, 'npm-drafts.txt'), 'utf8')).trim().split('\n');
  const browser = drafts.filter(line => line.includes(' playwright test '));
  const enabled = browser.filter(line => line.includes('--grep @care-drafts-enabled'));
  assert.equal(enabled.length, 1, browser.join('\n'));
  const enabledPass = enabled[0]!;
  assert.ok(enabledPass.endsWith(' drafts=true ack=true'), enabledPass);
  assert.ok(browser.filter(line => line !== enabledPass).every(line => line.endsWith(' drafts=false ack=')), browser.join('\n'));
  assert.ok(browser.find(line => line.includes('--grep-invert'))?.includes('@care-drafts-enabled'));
  assert.match(drafts[drafts.indexOf(enabledPass) - 1]!, /^exec --no -- tsx scripts\/seed-e2e\.ts /);
});

test('Bash command harness keeps skipped browsers, unavailable services and failed grants blocking', {
  skip: !hasBash,
}, async t => {
  const setup = await fixture(t);
  const skipped = await setup.run('skipped', ['--no-e2e']);
  assert.equal(skipped.result.status, 1);
  assert.equal(skipped.evidence.checks.find(row => row.id === 'e2e-shipped')?.reason, 'skipped_by_request');
  const skippedSummary = await readFile(join(skipped.output, 'summary.txt'), 'utf8');
  assert.match(skippedSummary, /^ {2}e2e-shipped +blocked \(skipped_by_request\)$/m);
  assert.match(skippedSummary, /^Outcome: blocked$/m);
  const unavailable = await setup.run('unavailable', [], { ...setup.environment, CHECK_DISPOSABLE_LOCAL: 'false' });
  assert.equal(unavailable.evidence.checks.find(row => row.id === 'database-setup')?.reason, 'disposable_environment_required');
  assert.notEqual(unavailable.result.status, 0);
  await writeFile(join(setup.home, 'fail-grants'), '');
  const failed = await setup.run('failed-grants');
  assert.equal(failed.evidence.checks.find(row => row.id === 'grant-roles')?.status, 'failed');
  assert.equal(failed.evidence.checks.find(row => row.id === 'db-test')?.status, 'not_run');
  assert.equal(failed.result.status, 1);
  assert.equal(failed.evidence.checks.find(row => row.id === 'cleanup')?.status, 'passed');
  const failedSummary = await readFile(join(failed.output, 'summary.txt'), 'utf8');
  assert.match(failedSummary, /^ {2}grant-roles +failed \(command_failed\)$/m);
  assert.match(failedSummary, /^Outcome: failed$/m);
});
