import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const LOCAL_CHECKS = [
  'checkout', 'install-web', 'install-api',
  'lint', 'lint-debt', 'typecheck', 'test', 'build', 'bundle-scope', 'extension-package',
  'api-typecheck', 'api-test', 'database-setup', 'migrate', 'grant-roles',
  'check-schema', 'check-types', 'check-queries', 'db-test',
  'storage-create', 'e2e-environment', 'e2e-migrate', 'e2e-seed',
  'e2e-build', 'e2e-shipped', 'e2e-build-full', 'e2e-reseed', 'e2e-full',
  'cleanup',
];

const reasons = new Set([
  'not_started', 'command_failed', 'prerequisite_missing', 'disposable_environment_required',
  'unsafe_endpoint', 'skipped_by_request', 'dependency_failed', 'interrupted',
]);

export function updateEvidence(file, action, name, value) {
  const now = new Date().toISOString();
  if (action === 'init') {
    if (!/^[a-f0-9]{40}$/.test(name) || !/^[a-f0-9]{16}$/.test(value)) throw new Error('Invalid run identity');
    writeFileSync(file, JSON.stringify({
      schemaVersion: 1, kind: 'local-checks', candidate: name, runId: value,
      startedAt: now, finishedAt: null, outcome: 'running',
      checks: LOCAL_CHECKS.map(id => ({
        id, status: 'not_run', exitCode: null, reason: 'not_started',
        startedAt: null, finishedAt: null, logHash: null,
      })),
      uncovered: ['container-images', 'native-ocr', 'deno', 'codeql', 'hosted-ci'],
    }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    return;
  }
  const report = JSON.parse(readFileSync(file, 'utf8'));
  if (report.finishedAt) throw new Error('Run already finalized');
  const check = report.checks.find(row => row.id === name);
  if (action === 'complete') {
    for (const row of report.checks) {
      if (row.status === 'running') {
        row.status = 'failed';
        row.reason = 'interrupted';
        row.finishedAt = now;
      }
    }
    report.finishedAt = now;
    report.outcome = report.checks.some(row => row.status === 'failed') ? 'failed'
      : report.checks.every(row => row.status === 'passed') ? 'passed' : 'blocked';
  } else {
    if (!check) throw new Error('Unknown check');
    if (action === 'start' && check.status === 'not_run') {
      Object.assign(check, { status: 'running', startedAt: now, reason: null });
    } else if (action === 'finish' && check.status === 'running' && /^\d+$/.test(value)) {
      const exitCode = Number(value);
      if (exitCode > 255) throw new Error('Invalid exit code');
      const log = join(dirname(file), 'logs', `${name}.log`);
      if (statSync(log).size > 128 * 1024 * 1024) throw new Error('Check log exceeds evidence limit');
      Object.assign(check, {
        status: exitCode === 0 ? 'passed' : 'failed', exitCode, finishedAt: now,
        reason: exitCode === 0 ? null : 'command_failed',
        logHash: createHash('sha256').update(readFileSync(log)).digest('hex'),
      });
    } else if (action === 'block' && check.status === 'not_run' && reasons.has(value)) {
      Object.assign(check, { status: 'blocked', reason: value, finishedAt: now });
    } else {
      throw new Error('Invalid check transition');
    }
  }
  const temporary = `${file}.${randomBytes(8).toString('hex')}.tmp`;
  writeFileSync(temporary, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  renameSync(temporary, file);
}

// The readable ending of summary.txt, so a pasted summary cannot omit blocked,
// skipped, unrun or uncovered checks.
export function summarizeEvidence(file) {
  const report = JSON.parse(readFileSync(file, 'utf8'));
  if (!report.finishedAt) throw new Error('Run not finalized');
  const open = report.checks.filter(row => row.status === 'failed' || row.status === 'blocked');
  const unrun = report.checks.filter(row => row.status === 'not_run').length;
  const lines = [];
  if (open.length || unrun) lines.push('Not passed:');
  for (const row of open) lines.push(`  ${row.id.padEnd(18)} ${row.status} (${row.reason})`);
  if (unrun) lines.push(`  ${unrun} ${unrun === 1 ? 'check' : 'checks'} not run`);
  lines.push(`Not covered locally: ${report.uncovered.join(', ')}`, `Outcome: ${report.outcome}`);
  return lines.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , file, action, name, value] = process.argv;
  try {
    if (action === 'summary') process.stdout.write(summarizeEvidence(file));
    else updateEvidence(file, action, name, value);
  } catch {
    console.error(action === 'summary' ? 'Could not summarize local check evidence; see local-checks.json.'
      : 'Could not record local check evidence; qualification must remain blocked.');
    process.exitCode = 2;
  }
}
