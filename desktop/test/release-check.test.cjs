const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { checkRelease, checksumOf, parseUpdateMetadata } = require('../release-check.cjs');
const version = require('../package.json').version;
const sha512Of = value => createHash('sha512').update(value).digest('base64');
const evidence = {
  GPTDOC_DESKTOP_QUALIFICATION_REFERENCE: 'synthetic-fixture',
  GPTDOC_SIGNING_ATTESTATION_REFERENCE: 'synthetic-fixture',
};
const config = JSON.stringify({ development: false, appUrl: 'https://app.example.test/app',
  apiUrl: 'https://api.example.test', updateUrl: 'https://updates.example.test/gptdoc/' });
const metadata = sha512 => `version: ${version}
files:
  - url: GPTDoc Setup ${version}.exe
    sha512: ${sha512}
    size: 16
path: GPTDoc Setup ${version}.exe
sha512: ${sha512}
releaseDate: '2026-11-26T00:00:00.000Z'
`;
async function fixture(t, sha512) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gptdoc-release-check-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const output = path.join(root, 'release');
  await fs.mkdir(output);
  await fs.writeFile(path.join(output, `GPTDoc Setup ${version}.exe`), 'synthetic-artifact');
  await fs.writeFile(path.join(output, `GPTDoc Setup ${version}.exe.blockmap`), 'synthetic-blockmap');
  const configPath = path.join(root, 'config.json');
  await fs.writeFile(configPath, config);
  const metadataPath = path.join(output, 'latest.yml');
  await fs.writeFile(metadataPath, metadata(sha512));
  return { root, output, configPath, metadataPath, artifact: path.join(output, `GPTDoc Setup ${version}.exe`) };
}
function run(overrides = {}) {
  return checkRelease({ platform: 'win32', exec: () => '', verify: () => {}, readVersion: () => version, ...overrides });
}
const codes = result => result.problems.map(problem => problem.code);

test('release check refuses an artifact whose checksum does not match latest.yml', async t => {
  const files = await fixture(t, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==');
  for (const [key, value] of Object.entries(evidence)) process.env[key] = value;
  t.after(() => { for (const key of Object.keys(evidence)) delete process.env[key]; });
  const wrong = run({ configPath: files.configPath, outputDir: files.output });
  assert.equal(wrong.releasable, false);
  assert.ok(codes(wrong).includes('checksum'));
  await fs.writeFile(files.metadataPath, metadata(checksumOf(files.artifact)));
  const passing = run({ configPath: files.configPath, outputDir: files.output });
  assert.equal(codes(passing).includes('checksum'), false);
  assert.equal(codes(passing).includes('signature'), false);
  assert.equal(codes(passing).includes('artifact-version'), false);
  assert.equal(passing.releasable, true, JSON.stringify(passing.problems));
});
test('release check refuses a development or localhost configuration', async t => {
  const files = await fixture(t, sha512Of('synthetic-artifact'));
  const localConfig = path.join(files.root, 'local.json');
  await fs.writeFile(localConfig, JSON.stringify({ development: false, appUrl: 'https://localhost:17683/app',
    apiUrl: 'https://api.example.test', updateUrl: 'https://updates.example.test/gptdoc/' }));
  const devConfig = path.join(files.root, 'dev.json');
  await fs.writeFile(devConfig, JSON.stringify({ development: true, appUrl: 'http://localhost:17683/app',
    apiUrl: 'http://localhost:8080' }));
  const local = run({ configPath: localConfig, outputDir: files.output });
  const dev = run({ configPath: devConfig, outputDir: files.output });
  assert.ok(codes(local).includes('config-localhost'));
  assert.ok(codes(dev).includes('config-development'));
  assert.equal(local.releasable, false); assert.equal(dev.releasable, false);
});
test('release check refuses a missing artifact and skips other hosts without passing', async t => {
  const files = await fixture(t, sha512Of('synthetic-artifact'));
  const missing = run({ configPath: files.configPath, outputDir: path.join(files.root, 'nothing') });
  assert.ok(codes(missing).includes('artifact-missing'));
  const skipped = checkRelease({ configPath: files.configPath, outputDir: files.output, platform: 'linux' });
  assert.equal(skipped.releasable, false);
  assert.ok(codes(skipped).includes('platform-skip'));
});
test('release-check exits non-zero through the CLI when the checksum mismatches', async t => {
  const files = await fixture(t, 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==');
  const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'release-check.cjs'),
    '--config', files.configPath, '--output', files.output, '--platform', 'win32'],
  { encoding: 'utf8', env: { ...process.env, ...evidence }, timeout: 120000 });
  const reported = JSON.parse(result.stdout);
  assert.equal(result.status, 1);
  assert.ok(reported.problems.some(problem => problem.code === 'checksum'));
  assert.ok(reported.problems.some(problem => problem.code === 'signature'), 'an unsigned fixture must be refused');
});
test('the release build refuses to start without the signing configuration', () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'build.cjs'), 'windows', '--release'],
    { encoding: 'utf8', env: { ...process.env, GPTDOC_DESKTOP_CONFIG: '', GPTDOC_UPDATE_FEED: '' } });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /GPTDOC_DESKTOP_CONFIG is required for a signed release build/);
  const directory = spawnSync(process.execPath, [path.join(__dirname, '..', 'build.cjs'), 'dir', '--release'],
    { encoding: 'utf8', env: { ...process.env } });
  assert.notEqual(directory.status, 0);
  assert.match(directory.stderr, /must produce an installer/);
});
test('update metadata parser reads version, path and every sha512', () => {
  const parsed = parseUpdateMetadata(metadata('abc+/='));
  assert.equal(parsed.version, version);
  assert.equal(parsed.path, `GPTDoc Setup ${version}.exe`);
  assert.deepEqual(parsed.sha512, ['abc+/=', 'abc+/=']);
});
