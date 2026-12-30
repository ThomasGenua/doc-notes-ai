import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { JobResult } from './jobs.js';

/**
 * Whether a production backup may write plaintext PHI.
 *
 * The dump is every chart. Encrypting it is the difference between a lost
 * drive being an inconvenience and being a reportable breach. Development
 * dumps stay plaintext-with-a-warning (the previous behaviour). Production
 * refuses unless an age recipient is set, or the operator has recorded a
 * documented exception via BACKUP_ALLOW_PLAINTEXT.
 */
export function backupPlaintextRefusal(): string | null {
  if (process.env.BACKUP_AGE_RECIPIENT) return null;
  if (process.env.BACKUP_ALLOW_PLAINTEXT === 'true') return null;
  if (process.env.NODE_ENV === 'production') {
    return (
      'BACKUP_AGE_RECIPIENT is required in production. Generate an age keypair ' +
      '(private key OFF this host) or set BACKUP_ALLOW_PLAINTEXT=true for a documented exception.'
    );
  }
  return null;
}

const AGE_RECIPIENT = /^age1[02-9ac-hj-np-z]{58}$/;
// age-keygen 1.4 and later generate a post-quantum hybrid ML-KEM-768 + X25519
// recipient (age1pq1...) by default. The age in the server image (1.1.1) cannot
// encrypt to it without age-plugin-pq, so every backup would fail at encryption.
const AGE_POST_QUANTUM_RECIPIENT = /^age1pq1[02-9ac-hj-np-z]+$/;
const SSH_RECIPIENT = /^ssh-(ed25519|rsa) [A-Za-z0-9+/=]+/;
const AWS_ACCOUNT_ID = /^\d{12}$/;

function env(name: string): string {
  return process.env[name]?.trim() ?? '';
}

export function backupBucketName(dest: string): string {
  return dest.replace(/^s3:\/\//, '').split('/')[0] ?? '';
}

/**
 * Every reason the configured backup would not be an encrypted, off-machine,
 * second-account backup. Empty means the configuration is coherent; it does
 * not prove the bucket exists (`npm run backup:check -- --live` does that).
 *
 * Production treats a local-only backup the same way it treats a plaintext
 * one: refused unless an exception is recorded. A dump on the database host
 * does not survive the loss of that host, which is the case it exists for, and
 * a nightly green tick for it is the false comfort issue #16 is about.
 */
export function backupConfigProblems(): string[] {
  const problems: string[] = [];
  const production = process.env.NODE_ENV === 'production';
  const recipient = env('BACKUP_AGE_RECIPIENT');
  const dest = env('BACKUP_S3_DEST');
  const owner = env('BACKUP_S3_EXPECTED_BUCKET_OWNER');
  const clinicalOwner = env('S3_EXPECTED_BUCKET_OWNER');
  const keepDumps = env('BACKUP_KEEP_DUMPS');

  const plaintext = backupPlaintextRefusal();
  if (plaintext) problems.push(plaintext);

  if (recipient) {
    if (recipient.startsWith('AGE-SECRET-KEY-')) {
      problems.push(
        'BACKUP_AGE_RECIPIENT holds an age PRIVATE key. Use the public key (age1...) and move ' +
          'the private key off this host; treat it as exposed and generate a new pair.',
      );
    } else if (AGE_POST_QUANTUM_RECIPIENT.test(recipient)) {
      problems.push(
        'BACKUP_AGE_RECIPIENT is a post-quantum age recipient (age1pq1...). The age in the server ' +
          'image (1.1.1) cannot encrypt to it without age-plugin-pq. Generate a classic X25519 ' +
          'keypair with: age-keygen -pq=false -o backup-key.txt',
      );
    } else if (!AGE_RECIPIENT.test(recipient) && !SSH_RECIPIENT.test(recipient)) {
      problems.push('BACKUP_AGE_RECIPIENT is not an age public key (age1...).');
    }
  }

  if (dest) {
    if (!/^s3:\/\/[a-z0-9][a-z0-9.-]{1,61}[a-z0-9](\/.*)?$/.test(dest)) {
      problems.push('BACKUP_S3_DEST must look like s3://bucket/prefix.');
    } else if (env('S3_BUCKET') && backupBucketName(dest) === env('S3_BUCKET')) {
      problems.push('BACKUP_S3_DEST must not be the clinical S3_BUCKET.');
    }
    if (owner && !AWS_ACCOUNT_ID.test(owner)) {
      problems.push('BACKUP_S3_EXPECTED_BUCKET_OWNER must be a twelve-digit AWS account id.');
    } else if (!owner && production) {
      problems.push(
        'BACKUP_S3_EXPECTED_BUCKET_OWNER is required in production: the backup account id, ' +
          'so uploads cannot land in a same-named bucket somewhere else.',
      );
    }
    if (owner && clinicalOwner && owner === clinicalOwner) {
      problems.push(
        'BACKUP_S3_EXPECTED_BUCKET_OWNER is the same account as S3_EXPECTED_BUCKET_OWNER. ' +
          'Backups belong in a separate AWS account so a compromise of this one cannot delete them.',
      );
    }
  } else if (production && env('BACKUP_ALLOW_LOCAL_ONLY') !== 'true') {
    problems.push(
      'BACKUP_S3_DEST is required in production: a dump on the database host does not survive ' +
        'losing the host. Set it, or BACKUP_ALLOW_LOCAL_ONLY=true for a documented exception.',
    );
  }

  if (keepDumps && !/^[1-9][0-9]*$/.test(keepDumps)) {
    problems.push(
      'BACKUP_KEEP_DUMPS must be a whole number of days (1 or more). Leave it empty to keep every dump.',
    );
  }

  return problems;
}

/**
 * Live PostgreSQL archive settings, as pg_settings and pg_stat_archiver
 * report them. Kept as plain data so the rules can be tested without a
 * database.
 */
export interface WalArchiveSettings {
  archiveMode: string;
  archiveCommand: string;
  archiveTimeoutSeconds: number;
  walLevel: string;
  lastArchivedAt: Date | null;
  lastFailedAt: Date | null;
  failedCount?: number;
}

/** The RPO target: archive_timeout=300 means at most five minutes of WAL. */
export const RPO_ARCHIVE_TIMEOUT_SECONDS = 300;
/** A quiet database must still archive a segment within the hour. */
const WAL_ARCHIVE_FRESHNESS_MS = 60 * 60 * 1000;

/**
 * Every reason continuous archiving would not meet the five-minute recovery
 * point. Empty means the running server is archiving; it does not prove the
 * shipper is uploading, which is what the drill and the bucket lifecycle
 * checks are for.
 */
export function walArchiveProblems(settings: WalArchiveSettings, now = new Date()): string[] {
  const problems: string[] = [];
  const mode = settings.archiveMode.trim();
  const command = settings.archiveCommand.trim();
  const level = settings.walLevel.trim();

  if (mode !== 'on' && mode !== 'always') {
    problems.push(
      `archive_mode is ${mode || 'off'}: continuous WAL archiving is not configured, so the ` +
        'recovery point is the last nightly dump.',
    );
  }
  if (!command || command === '(disabled)') {
    problems.push(
      'archive_command is empty: PostgreSQL will fill pg_wal and never release a segment, ' +
        'and no WAL can be replayed.',
    );
  }
  if (!Number.isFinite(settings.archiveTimeoutSeconds) || settings.archiveTimeoutSeconds <= 0) {
    problems.push(
      'archive_timeout is 0: WAL is archived only when a segment fills, so a quiet clinic ' +
        'has no bounded recovery point.',
    );
  } else if (settings.archiveTimeoutSeconds > RPO_ARCHIVE_TIMEOUT_SECONDS) {
    problems.push(
      `archive_timeout is ${settings.archiveTimeoutSeconds}s; it must be ${RPO_ARCHIVE_TIMEOUT_SECONDS}s ` +
        'or less for the five-minute RPO target.',
    );
  }
  if (level !== 'replica' && level !== 'logical') {
    problems.push(`wal_level is ${level || 'unknown'}; it must be replica (or logical) for base-backup recovery.`);
  }

  if (!settings.lastArchivedAt) {
    problems.push('PostgreSQL has archived no WAL segments yet (pg_stat_archiver.last_archived_time is null).');
  } else {
    const age = now.getTime() - settings.lastArchivedAt.getTime();
    if (age > WAL_ARCHIVE_FRESHNESS_MS) {
      const minutes = Math.floor(age / 60_000);
      problems.push(
        `the last archived WAL segment is ${minutes} minutes old; it must be under 60. ` +
          'Check pg_stat_archiver and the archive_command.',
      );
    }
  }

  if (settings.lastFailedAt && (!settings.lastArchivedAt || settings.lastFailedAt > settings.lastArchivedAt)) {
    const count = settings.failedCount ? ` (${settings.failedCount} failed attempts)` : '';
    problems.push(
      `the last WAL archive attempt failed after the last success${count}; ` +
        'check pg_stat_archiver and the archive_command.',
    );
  }

  return problems;
}

/**
 * The local retention rule. A retention shorter than the base-backup interval
 * would prune the only restorable base backup before its replacement exists,
 * which looks like a green check and is not one.
 */
export function walRetentionProblem(
  raw: string | undefined,
  baseBackupIntervalDays = 7,
): string | null {
  const value = raw?.trim() ?? '';
  if (!value) {
    return 'WAL_ARCHIVE_RETENTION_DAYS is unset: local base backups and WAL are never pruned, or a ' +
      'script invented a period nobody chose.';
  }
  if (!/^[1-9][0-9]*$/.test(value)) {
    return 'WAL_ARCHIVE_RETENTION_DAYS must be a positive whole number of days.';
  }
  if (Number(value) < baseBackupIntervalDays) {
    return (
      `WAL_ARCHIVE_RETENTION_DAYS is ${value} days, shorter than ` +
      `WAL_BASE_BACKUP_INTERVAL_DAYS (${baseBackupIntervalDays}): the only base backup can be ` +
      'pruned before its replacement exists.'
    );
  }
  return null;
}

/** A missing or stale drill marker is a warning, never a hard failure. */
export function drillMarkerProblem(
  lastDrill: Date | null,
  now = new Date(),
  markerPath = 'the drill marker',
): string | null {
  if (!lastDrill) {
    return (
      `no restore drill marker at ${markerPath}: run deploy/restore-drill.sh. ` +
      'A backup nobody has restored is a hypothesis.'
    );
  }
  const days = Math.floor((now.getTime() - lastDrill.getTime()) / 86_400_000);
  if (days > 30) {
    return (
      `the last restore drill at ${markerPath} was ${days} days ago; the target is every 30 days.`
    );
  }
  return null;
}

function backupScriptPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, '..', '..', 'scripts', 'backup.sh');
}

/**
 * Runs server/scripts/backup.sh and returns its recorded detail.
 *
 * The script already writes scheduled_job_runs on the way out. The scheduler
 * also records, so the child is told to skip its own ledger write
 * (BACKUP_SKIP_RECORD) and this process owns the row — one success, one
 * failure, never two of each.
 */
export async function runBackup(): Promise<JobResult> {
  const problems = backupConfigProblems();
  if (problems.length) throw new Error(problems.join(' '));

  const script = backupScriptPath();
  const outDir = process.env.BACKUP_DIR || './backups';

  const stdout = await new Promise<string>((resolve, reject) => {
    const child = spawn(script, [outDir], {
      env: { ...process.env, BACKUP_SKIP_RECORD: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (c: Buffer) => {
      out += c.toString();
    });
    child.stderr.on('data', (c: Buffer) => {
      err += c.toString();
    });
    child.on('error', (e) => reject(e));
    child.on('close', (code) => {
      if (code === 0) resolve(out);
      else reject(new Error(err.trim() || out.trim() || `backup.sh exited ${code}`));
    });
  });

  const file = stdout.trim().split('\n').at(-1) ?? '';
  return {
    detail: {
      file,
      encrypted: Boolean(process.env.BACKUP_AGE_RECIPIENT),
      off_machine: Boolean(process.env.BACKUP_S3_DEST),
      object_lock_required: process.env.BACKUP_REQUIRE_OBJECT_LOCK === 'true',
    },
  };
}
