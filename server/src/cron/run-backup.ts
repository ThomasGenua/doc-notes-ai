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

  const plaintext = backupPlaintextRefusal();
  if (plaintext) problems.push(plaintext);

  if (recipient) {
    if (recipient.startsWith('AGE-SECRET-KEY-')) {
      problems.push(
        'BACKUP_AGE_RECIPIENT holds an age PRIVATE key. Use the public key (age1...) and move ' +
          'the private key off this host; treat it as exposed and generate a new pair.',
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

  return problems;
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
