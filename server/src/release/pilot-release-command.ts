import { execFileSync, spawn } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { EvidenceFileError, hashEvidenceFile, type ArtifactReference } from './evidence-files.js';
import { evaluatePilotReadiness, readinessManifestSchema } from './pilot-readiness.js';

const usage = 'check:pilot-release --manifest <packet.json> [--candidate <full-SHA>] [--output <new-directory>] [--evidence-only] [--json]';
interface Arguments {
  manifest: string; candidate?: string; output?: string; evidenceOnly: boolean; json: boolean;
}
function argumentsFor(args: string[]): Arguments {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let index = 0; index < args.length; index++) {
    const key = args[index]!;
    if (values.has(key) || flags.has(key)) throw new Error('Duplicate argument');
    if (key === '--evidence-only' || key === '--json') flags.add(key);
    else if (['--manifest', '--candidate', '--output'].includes(key)) {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error('Missing argument');
      values.set(key, value);
    } else throw new Error('Unknown argument');
  }
  const manifest = values.get('--manifest');
  if (!manifest) throw new Error('Manifest required');
  const candidate = values.get('--candidate'), output = values.get('--output');
  if (candidate && !/^[a-f0-9]{40}$/.test(candidate)) throw new Error('Full candidate SHA required');
  return {
    manifest, evidenceOnly: flags.has('--evidence-only'), json: flags.has('--json'),
    ...(candidate ? { candidate } : {}), ...(output ? { output } : {}),
  };
}

function git(root: string, args: string[]) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000,
  }).trim();
}
const inside = (root: string, path: string) => {
  const rel = relative(root, path);
  return !rel || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

async function outputDirectory(root: string, requested?: string) {
  if (!requested) {
    const parent = await realpath(tmpdir());
    if (inside(root, parent)) throw new Error('Evidence directory must be outside the source tree');
    return mkdtemp(join(parent, 'gptdoc-readiness-'));
  }
  const path = resolve(requested);
  const parent = await realpath(dirname(path));
  const actual = join(parent, basename(path));
  if (inside(root, actual)) throw new Error('Evidence directory must be outside the source tree');
  await mkdir(actual, { mode: 0o700 });
  return actual;
}

async function runLocal(root: string, output: string) {
  const log = openSync(join(output, 'local-runner.log'), 'wx', 0o600);
  // The manifest never supplies commands. Full execution is the existing POSIX
  // runner; native Windows users can review existing evidence with --evidence-only.
  const script = join(root, 'scripts', 'pre-merge-check.sh').replaceAll('\\', '/');
  const directory = join(output, 'local').replaceAll('\\', '/');
  try {
    return await new Promise<number>(resolveExit => {
      const child = spawn('bash', [script, 'HEAD', '--output', directory], {
        cwd: root, stdio: ['ignore', log, log], windowsHide: true,
      });
      let interrupted = false, settled = false;
      const interrupt = () => { interrupted = true; child.kill('SIGTERM'); };
      const finish = (code: number) => {
        if (settled) return;
        settled = true;
        process.removeListener('SIGINT', interrupt);
        process.removeListener('SIGTERM', interrupt);
        resolveExit(interrupted ? 130 : code);
      };
      process.once('SIGINT', interrupt);
      process.once('SIGTERM', interrupt);
      child.once('error', () => finish(2));
      child.once('close', code => finish(code ?? 2));
    });
  } finally {
    closeSync(log);
  }
}

export async function runPilotReleaseCommand(args: string[], repositoryRoot: string): Promise<number> {
  let parsed: Arguments;
  try { parsed = argumentsFor(args); }
  catch { console.error(usage); return 2; }
  try {
    const root = await realpath(repositoryRoot);
    const head = git(root, ['rev-parse', 'HEAD']);
    const candidate = parsed.candidate ?? head;
    if (candidate !== head || !/^[a-f0-9]{40}$/.test(head)
      || git(root, ['status', '--porcelain', '--untracked-files=normal'])) {
      console.error('Qualification requires a clean checkout of the exact candidate. Commit or isolate the intended changes first.');
      return 2;
    }
    const path = await realpath(resolve(parsed.manifest));
    const size = (await stat(path)).size;
    if (size < 1 || size > 8 * 1024 * 1024) throw new Error('Manifest size limit');
    const manifest = readinessManifestSchema.parse(JSON.parse(await readFile(path, 'utf8')));
    if (manifest.candidate !== candidate) {
      console.error('The manifest belongs to a different candidate.');
      return 2;
    }
    const output = await outputDirectory(root, parsed.output);
    let local: { directory: string; reference: ArtifactReference } | undefined;
    let localRunFailed = false;
    if (!parsed.evidenceOnly) {
      // A failed new run must never fall back to an older successful artifact.
      delete manifest.artifacts.localChecks;
      const exitCode = await runLocal(root, output);
      localRunFailed = exitCode !== 0;
      try {
        const file = await hashEvidenceFile(output, 'local/local-checks.json');
        local = { directory: output, reference: { path: 'local/local-checks.json', sha256: file.sha256 } };
      } catch (error) {
        if (!(error instanceof EvidenceFileError)) throw error;
        localRunFailed = true;
      }
    }
    // A concurrent source change cannot retroactively rename what the run tested.
    if (git(root, ['rev-parse', 'HEAD']) !== candidate || git(root, ['status', '--porcelain', '--untracked-files=normal'])) {
      console.error('The checkout changed during qualification. Local artifacts were retained, but no candidate report was approved.');
      return 2;
    }
    const report = await evaluatePilotReadiness(manifest, {
      directory: dirname(path), candidate, localRunFailed, ...(local ? { local } : {}),
    });
    await writeFile(join(output, 'readiness.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    if (parsed.json) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`Pilot evidence: ${report.outcome} (${candidate})`);
      for (const row of report.gates) console.log(`  ${row.status.padEnd(8)} ${row.id}: ${row.reason}`);
      console.log('Retention remains a later partner-expansion gate. This report does not authorize clinical use or deployment.');
      console.log(`Saved: ${join(output, 'readiness.json')}`);
    }
    return report.outcome === 'evidence_complete' ? 0 : 1;
  } catch {
    console.error('Pilot qualification could not validate its inputs or persist its report. Check prerequisites, paths and the documented schema; no raw evidence or credentials were logged.');
    return 2;
  }
}
