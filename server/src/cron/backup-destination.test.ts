import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * A dump must not be able to become a commit.
 *
 * `scripts/backup.sh` defaults to `./backups`, which is inside the working
 * tree, and twice an ordinary `git add -A` swept a dump of the whole database
 * into version control — patients, patient_notes and audit_logs, in the
 * history of every clone from then on. Both were synthetic development data.
 * The one that is not will look identical at the moment it happens, and by
 * then it cannot be fixed without rewriting history.
 *
 * This repository's own .gitignore now covers `backups/` and `*.dump`, which
 * is the stronger of the two protections because it applies to `git add` from
 * anywhere rather than only to this script. What it cannot cover is a
 * destination in SOMEBODY ELSE'S repository — `backup.sh /home/me/notes/data`
 * — which is what the script's own check is for, and what these tests pin.
 */

const SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../scripts/backup.sh',
);

/**
 * Runs the script far enough to reach the destination check.
 *
 * The database URL is deliberately unreachable: the check happens before
 * anything connects, so a refusal here is the check firing rather than the
 * dump failing. Both outcomes are non-zero, so the tests assert on the message
 * rather than on the exit code alone.
 */
function runAgainst(outDir: string): string {
  try {
    execFileSync('bash', [SCRIPT.split(path.sep).join('/'), '.'], {
      cwd: outDir,
      env: {
        ...process.env,
        DATABASE_ADMIN_URL: 'postgres://nobody@127.0.0.1:1/does-not-exist',
      },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000,
    });
    return '';
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string };
    return `${err.stdout ?? ''}${err.stderr ?? ''}`;
  }
}

function makeRepo(withIgnore: string | null): string {
  const root = mkdtempSync(path.join(tmpdir(), 'backup-dest-'));
  execFileSync('git', ['init', '-q', root], { stdio: 'ignore' });
  if (withIgnore !== null) writeFileSync(path.join(root, '.gitignore'), withIgnore);
  const data = path.join(root, 'data');
  mkdirSync(data);
  return data;
}

describe('backup destination', () => {
  it('refuses a destination inside a repository that would commit the dump', () => {
    const dest = makeRepo(null);
    try {
      assert.match(runAgainst(dest), /refusing to write into/);
    } finally {
      rmSync(path.dirname(dest), { recursive: true, force: true });
    }
  });

  it('allows a destination inside a repository that ignores dumps', () => {
    // The shape this repository is in after its own .gitignore entry. The run
    // still fails — there is no database at that URL — but it must fail on the
    // database rather than on the destination, or the check would block the
    // configuration it exists to make safe.
    const dest = makeRepo('*.dump\n');
    try {
      assert.doesNotMatch(runAgainst(dest), /refusing to write into/);
    } finally {
      rmSync(path.dirname(dest), { recursive: true, force: true });
    }
  });

  it('allows a destination outside any repository', () => {
    const dest = mkdtempSync(path.join(tmpdir(), 'backup-plain-'));
    try {
      assert.doesNotMatch(runAgainst(dest), /refusing to write into/);
    } finally {
      rmSync(dest, { recursive: true, force: true });
    }
  });
});
