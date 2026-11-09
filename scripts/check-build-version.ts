import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface BuildInfo {
  component: string;
  commit: string;
  shortCommit: string;
  dirty: boolean;
  builtAt: string;
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const expectedCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim();

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function localBuild(label: string, path: string): BuildInfo {
  try {
    return JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8')) as BuildInfo;
  } catch {
    throw new Error(`${label} build metadata is missing. Build the application first (${path}).`);
  }
}

async function remoteBuild(label: string, baseUrl: string, path: string): Promise<BuildInfo & { schemaVersion?: number; revision?: unknown }> {
  const url = `${baseUrl.replace(/\/$/, '')}${path}?v=${Date.now()}`;
  const response = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
  if (!response.ok) throw new Error(`${label} returned HTTP ${response.status} from ${url}`);
  return await response.json() as BuildInfo;
}

function verify(label: string, expectedComponent: string, info: BuildInfo): void {
  const clean = info.dirty ? 'dirty' : 'clean';
  console.log(`${label}: ${info.shortCommit} (${clean}, built ${info.builtAt})`);
  if (info.component !== expectedComponent) {
    throw new Error(`${label} identifies itself as ${info.component}, expected ${expectedComponent}.`);
  }
  if (info.commit !== expectedCommit) {
    throw new Error(`${label} is ${info.commit}, but the checked-out source is ${expectedCommit}.`);
  }
  if (info.dirty) throw new Error(`${label} was built from uncommitted source.`);
}

verify('Source/frontend bundle', 'frontend', localBuild('Frontend', 'dist/version.json'));
verify('Source/API bundle', 'api', localBuild('API', 'server/dist/version.json'));

const publicUrl = argument('--public-url');
if (publicUrl) verify('Served frontend', 'frontend', await remoteBuild('Served frontend', publicUrl, '/version.json'));

const apiUrl = argument('--api-url');
if (apiUrl) {
  // The public endpoint intentionally exposes no branch, path, build time or
  // working-tree metadata. It can attest a revision, not source cleanliness.
  const info = await remoteBuild('Running API', apiUrl, '/version');
  if (info.schemaVersion !== 1 || typeof info.revision !== 'string' || info.revision.length !== 40 || !/^[a-f0-9]{40}$/.test(info.revision)) {
    throw new Error('Running API did not report a known version 1 commit identity.');
  }
  if (info.revision !== expectedCommit) throw new Error('Running API revision does not match the checked-out source.');
  console.log('Running API: revision matches; working-tree cleanliness is not attested by the public endpoint.');
}

console.log(`All checked components match ${expectedCommit.slice(0, 7)}.`);
