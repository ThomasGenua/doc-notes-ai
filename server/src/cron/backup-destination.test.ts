import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  drillMarkerProblem,
  walArchiveProblems,
  walRetentionProblem,
  type WalArchiveSettings,
} from './run-backup.js';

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

const IS_WINDOWS = process.platform === 'win32';

/**
 * A shell that can actually run the script.
 *
 * Naming `bash` is not enough on Windows: with no Linux distribution installed,
 * `bash.exe` in System32 is the WSL launcher and fails on every invocation, and
 * Git for Windows bash cannot be handed `C:\...` paths. Resolution is probed
 * rather than assumed, and where no usable shell exists these cases skip with
 * that reason instead of reporting a pass nothing checked.
 */
function resolveBash(): string | null {
  const candidates = [
    process.env.GPTDOC_BASH,
    IS_WINDOWS ? 'C:\\Program Files\\Git\\bin\\bash.exe' : undefined,
    IS_WINDOWS ? 'C:\\Program Files\\Git\\usr\\bin\\bash.exe' : undefined,
    'bash',
  ].filter((candidate): candidate is string => Boolean(candidate));
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ['-c', 'exit 0'], { stdio: 'ignore', timeout: 10_000 });
      return candidate;
    } catch {
      // Not usable here; try the next candidate.
    }
  }
  return null;
}

const BASH = resolveBash();

const noBash = BASH === null
  ? {
      skip:
        'no POSIX bash can run scripts/backup.sh here (WSL has no distribution ' +
        'and Git for Windows bash was not found); set GPTDOC_BASH to a working one',
    }
  : {};

/** Git for Windows' bash wants /c/Users/... where Windows says C:\Users\... */
function shellPath(target: string, bash: string): string {
  if (!IS_WINDOWS || !/git/i.test(bash)) return target;
  const drive = /^([A-Za-z]):\\(.*)$/.exec(target);
  const letter = drive?.[1];
  const rest = drive?.[2];
  if (letter && rest !== undefined) return `/${letter.toLowerCase()}/${rest.replace(/\\/g, '/')}`;
  return target.replace(/\\/g, '/');
}

/**
 * Runs the script far enough to reach the destination check.
 *
 * The database URL is deliberately unreachable: the check happens before
 * anything connects, so a refusal here is the check firing rather than the
 * dump failing. Both outcomes are non-zero, so the tests assert on the message
 * rather than on the exit code alone.
 */
function runAgainst(outDir: string): string {
  if (BASH === null) throw new Error('runAgainst needs a POSIX bash');
  try {
    execFileSync(BASH, [shellPath(SCRIPT, BASH), shellPath(outDir, BASH)], {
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
  it('refuses a destination inside a repository that would commit the dump', noBash, () => {
    const dest = makeRepo(null);
    try {
      assert.match(runAgainst(dest), /refusing to write into/);
    } finally {
      rmSync(path.dirname(dest), { recursive: true, force: true });
    }
  });

  it('allows a destination inside a repository that ignores dumps', noBash, () => {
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

  it('allows a destination outside any repository', noBash, () => {
    const dest = mkdtempSync(path.join(tmpdir(), 'backup-plain-'));
    try {
      assert.doesNotMatch(runAgainst(dest), /refusing to write into/);
    } finally {
      rmSync(dest, { recursive: true, force: true });
    }
  });
});

/**
 * What a backup that fails leaves on the disk it shares with the database.
 *
 * Every retry left another full copy behind when the bucket could not be
 * reached, and an unencrypted fragment when the dump itself died — which the
 * restore drill, taking the newest file, would then have tried to restore.
 *
 * The tools are stand-ins: what is under test is the script's own housekeeping.
 */
const noStubs = IS_WINDOWS ? { skip: 'the stand-in tools are shell scripts' } : noBash;

describe('what a failed backup leaves behind', () => {
  /** A PATH whose pg_dump, pg_restore, node and date do what each test needs. */
  function tools(dump: 'works' | 'dies'): { path: string; root: string } {
    const root = mkdtempSync(path.join(tmpdir(), 'backup-tools-'));
    const write = (name: string, body: string) => {
      writeFileSync(path.join(root, name), `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(path.join(root, name), 0o755);
    };
    write('pg_dump', `for a in "$@"; do case "$a" in --file=*) echo "synthetic dump" > "\${a#--file=}";; esac; done; exit ${dump === 'dies' ? 1 : 0}`);
    write('pg_restore', 'echo "1; 0 0 TABLE public synthetic"');
    // The uploader: the bucket cannot be reached.
    write('node', 'exit 1');
    // One second apart, so each run has its own name without the test waiting.
    write('date', `n=$(( $(cat "${root}/n" 2>/dev/null || echo 0) + 1 )); echo $n > "${root}/n"; printf '20261222T0000%02dZ\\n' $n`);
    return { path: `${root}${path.delimiter}${process.env.PATH}`, root };
  }

  function backUp(outDir: string, stubs: string): number {
    if (BASH === null) throw new Error('backUp needs a POSIX bash');
    try {
      execFileSync(BASH, [SCRIPT, outDir], {
        env: {
          PATH: stubs,
          HOME: process.env.HOME,
          DATABASE_ADMIN_URL: 'postgres://nobody@127.0.0.1:1/does-not-exist',
          BACKUP_S3_DEST: 's3://synthetic-bucket/gptdoc',
          BACKUP_SKIP_RECORD: '1',
        },
        stdio: 'ignore',
        timeout: 30_000,
      });
      return 0;
    } catch (e) {
      return (e as { status?: number }).status ?? -1;
    }
  }

  it('is nothing at all when the dump did not finish', noStubs, () => {
    const out = mkdtempSync(path.join(tmpdir(), 'backup-out-'));
    const { path: stubs, root } = tools('dies');
    // And the fragment of a run that was killed too abruptly to tidy up.
    const abandoned = path.join(out, 'partial-gptdoc-20261221T000000Z.dump');
    writeFileSync(abandoned, 'synthetic fragment');
    const longAgo = new Date(Date.now() - 7 * 3_600_000);
    utimesSync(abandoned, longAgo, longAgo);
    try {
      assert.notEqual(backUp(out, stubs), 0);
      assert.deepEqual(readdirSync(out), []);
    } finally {
      rmSync(out, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('is the two newest copies, however often the upload fails', noStubs, () => {
    const out = mkdtempSync(path.join(tmpdir(), 'backup-out-'));
    const { path: stubs, root } = tools('works');
    // One that was sent, from an ordinary night: never this script's to remove.
    writeFileSync(path.join(out, 'gptdoc-20261220T000000Z.dump'), 'synthetic');
    try {
      for (let i = 0; i < 4; i++) assert.notEqual(backUp(out, stubs), 0, 'an upload that failed is a failed backup');
      const kept = readdirSync(out).filter((name) => name.endsWith('.dump')).sort();
      assert.equal(kept.length, 3, kept.join(', '));
      assert.equal(kept[0], 'gptdoc-20261220T000000Z.dump');
      assert.equal(readdirSync(out).filter((name) => name.startsWith('partial-')).length, 0);
      assert.deepEqual(
        readdirSync(out).filter((name) => name.endsWith('.unshipped')).map((name) => name.replace('.unshipped', '')).sort(),
        kept.slice(1),
      );
    } finally {
      rmSync(out, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  });
});

/**
 * Continuous WAL archiving is the difference between a five-minute recovery
 * point and a lost clinic day. These rules are what `npm run backup:check`
 * applies to the live pg_settings, so a server that looks healthy but is not
 * archiving fails the check rather than reporting a green tick.
 */
const NOW = new Date('2026-11-26T18:00:00Z');
const HEALTHY_ARCHIVE: WalArchiveSettings = {
  archiveMode: 'on',
  archiveCommand: '/bin/sh /opt/gptdoc/pg-archive-wal.sh %p %f',
  archiveTimeoutSeconds: 300,
  walLevel: 'replica',
  lastArchivedAt: new Date('2026-11-26T17:57:00Z'),
  lastFailedAt: null,
  failedCount: 0,
};

describe('WAL archive settings', () => {
  it('accepts a server that is archiving within the RPO target', () => {
    assert.deepEqual(walArchiveProblems(HEALTHY_ARCHIVE, NOW), []);
  });

  it('requires archive_mode on', () => {
    const problems = walArchiveProblems({ ...HEALTHY_ARCHIVE, archiveMode: 'off' }, NOW);
    assert.match(problems.join(' '), /archive_mode is off/);
  });

  it('requires a non-empty archive_command', () => {
    assert.match(
      walArchiveProblems({ ...HEALTHY_ARCHIVE, archiveCommand: '  ' }, NOW).join(' '),
      /archive_command is empty/,
    );
    assert.match(
      walArchiveProblems({ ...HEALTHY_ARCHIVE, archiveCommand: '(disabled)' }, NOW).join(' '),
      /archive_command is empty/,
    );
  });

  it('requires archive_timeout at or below five minutes', () => {
    assert.match(
      walArchiveProblems({ ...HEALTHY_ARCHIVE, archiveTimeoutSeconds: 0 }, NOW).join(' '),
      /archive_timeout is 0/,
    );
    assert.match(
      walArchiveProblems({ ...HEALTHY_ARCHIVE, archiveTimeoutSeconds: 600 }, NOW).join(' '),
      /must be 300s or less/,
    );
  });

  it('requires wal_level that can restore a base backup', () => {
    const problems = walArchiveProblems({ ...HEALTHY_ARCHIVE, walLevel: 'minimal' }, NOW);
    assert.match(problems.join(' '), /wal_level is minimal/);
  });

  it('flags an archive that has never run', () => {
    const problems = walArchiveProblems({ ...HEALTHY_ARCHIVE, lastArchivedAt: null }, NOW);
    assert.match(problems.join(' '), /archived no WAL segments yet/);
  });

  it('flags WAL older than an hour', () => {
    const problems = walArchiveProblems(
      { ...HEALTHY_ARCHIVE, lastArchivedAt: new Date('2026-11-26T16:30:00Z') },
      NOW,
    );
    assert.match(problems.join(' '), /90 minutes old/);
  });

  it('flags an archive attempt that failed after the last success', () => {
    const problems = walArchiveProblems(
      {
        ...HEALTHY_ARCHIVE,
        lastFailedAt: new Date('2026-11-26T17:59:00Z'),
        failedCount: 3,
      },
      NOW,
    );
    assert.match(problems.join(' '), /last WAL archive attempt failed/);
  });
});

describe('WAL retention', () => {
  it('requires a positive retention period', () => {
    assert.match(walRetentionProblem(undefined) ?? '', /is unset/);
    assert.match(walRetentionProblem('0') ?? '', /positive whole number/);
    assert.match(walRetentionProblem('seven') ?? '', /positive whole number/);
  });

  it('refuses retention shorter than the base-backup interval', () => {
    assert.match(walRetentionProblem('3', 7) ?? '', /shorter than/);
    assert.equal(walRetentionProblem('30', 7), null);
  });
});

describe('restore drill marker', () => {
  it('warns when no drill has run', () => {
    const problem = drillMarkerProblem(null, NOW, '/var/backups/gptdoc/restore-drill.last');
    assert.match(problem ?? '', /no restore drill marker/);
  });

  it('warns when the last drill is older than 30 days', () => {
    const problem = drillMarkerProblem(new Date('2026-10-01T00:00:00Z'), NOW, '/tmp/marker');
    assert.match(problem ?? '', /56 days ago/);
  });

  it('is quiet for a drill inside 30 days', () => {
    assert.equal(drillMarkerProblem(new Date('2026-11-20T00:00:00Z'), NOW, '/tmp/marker'), null);
  });
});
