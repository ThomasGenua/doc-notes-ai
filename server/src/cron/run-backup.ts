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
  const plaintext = backupPlaintextRefusal();
  if (plaintext) throw new Error(plaintext);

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
