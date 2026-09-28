import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function git(args: string[]): string | undefined {
  try {
    return execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return undefined;
  }
}

const output = argument('--output');
const component = argument('--component');
if (!output || !component) {
  throw new Error('Usage: generate-build-info.ts --output <path> --component <name>');
}

const packageJson = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8')) as { version?: string };
const commit = process.env.APP_VERSION || process.env.GIT_COMMIT || git(['rev-parse', 'HEAD']) || 'unknown';
const branch = process.env.GIT_BRANCH || git(['branch', '--show-current']) || 'unknown';
const dirty = Boolean(git(['status', '--porcelain']));
const buildInfo = {
  application: 'GPTDoc',
  component,
  version: packageJson.version || '0.0.0',
  commit,
  shortCommit: commit === 'unknown' ? 'unknown' : commit.slice(0, 7),
  branch,
  dirty,
  builtAt: new Date().toISOString(),
};

// npm runs this script from the package being built. Resolve the output from
// that package so `dist/version.json` means root/dist for the frontend and
// server/dist for the API, even when both builds run at the same time.
const outputPath = resolve(process.cwd(), output);
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(buildInfo, null, 2)}\n`);
console.log(`${component} build version: ${buildInfo.shortCommit}${dirty ? ' (dirty)' : ''}`);
