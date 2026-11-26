/**
 * Read-only check that backups will be encrypted, off-machine and in a
 * separate account, and that continuous WAL archiving is actually running.
 *
 *   npm run backup:check               # configuration and live archive state
 *   npm run backup:check -- --live     # also inspect the bucket with S3 reads
 *
 * --live never writes: an object-locked probe object could not be deleted.
 * The first real backup is what proves PutObject works. Prints no secrets.
 *
 * Nothing here drops, restores or uploads anything.
 */
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import {
  GetBucketLifecycleConfigurationCommand,
  GetBucketLocationCommand,
  GetBucketVersioningCommand,
  GetObjectLockConfigurationCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Client } from 'pg';
import {
  backupBucketName,
  backupConfigProblems,
  drillMarkerProblem,
  walArchiveProblems,
  walRetentionProblem,
  type WalArchiveSettings,
} from '../src/cron/run-backup.js';

const live = process.argv.includes('--live');
const failures = backupConfigProblems();
const passes: string[] = [];
const warnings: string[] = [];
const skips: string[] = [];

function errorMessage(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

const recipient = process.env.BACKUP_AGE_RECIPIENT?.trim();
const dest = process.env.BACKUP_S3_DEST?.trim();
const owner = process.env.BACKUP_S3_EXPECTED_BUCKET_OWNER?.trim() || undefined;

if (recipient) {
  try {
    execFileSync('age', ['--version'], { stdio: 'ignore' });
    passes.push('age is installed and BACKUP_AGE_RECIPIENT is set.');
  } catch {
    failures.push("BACKUP_AGE_RECIPIENT is set but 'age' is not installed; every backup would fail.");
  }
} else {
  failures.push('BACKUP_AGE_RECIPIENT is unset: backups are plaintext PHI.');
}

if (!dest) {
  failures.push('BACKUP_S3_DEST is unset: backups exist only on this host.');
} else if (!live) {
  passes.push('BACKUP_S3_DEST is set (run with --live to inspect the bucket).');
} else {
  const Bucket = backupBucketName(dest);
  const client = new S3Client({});
  const req = { Bucket, ExpectedBucketOwner: owner };
  try {
    const location = await client.send(new GetBucketLocationCommand(req));
    if (location.LocationConstraint === 'ca-central-1') passes.push('Bucket is in ca-central-1.');
    else failures.push(`Bucket is in ${location.LocationConstraint || 'us-east-1'}, not ca-central-1.`);
  } catch (e) {
    failures.push(`Cannot read the bucket location (${errorMessage(e)}).`);
  }
  try {
    const versioning = await client.send(new GetBucketVersioningCommand(req));
    if (versioning.Status === 'Enabled') passes.push('Versioning is enabled.');
    else failures.push('Versioning is not enabled on the backup bucket.');
  } catch (e) {
    failures.push(`Cannot read bucket versioning (${errorMessage(e)}).`);
  }
  try {
    const lock = await client.send(new GetObjectLockConfigurationCommand(req));
    const retention = lock.ObjectLockConfiguration?.Rule?.DefaultRetention;
    if (lock.ObjectLockConfiguration?.ObjectLockEnabled !== 'Enabled') {
      failures.push('Object Lock is not enabled on the backup bucket.');
    } else if (!retention?.Mode) {
      failures.push('Object Lock has no default retention; uploads would be unlocked.');
    } else {
      const period = retention.Days ? `${retention.Days} days` : `${retention.Years} years`;
      passes.push(`Object Lock default retention: ${retention.Mode}, ${period}.`);
      if (retention.Mode !== 'COMPLIANCE') {
        failures.push('Object Lock is GOVERNANCE: a privileged principal can still delete history. Use COMPLIANCE.');
      }
    }
  } catch (e) {
    failures.push(`Cannot read Object Lock configuration (${errorMessage(e)}).`);
  }
  try {
    const lifecycle = await client.send(new GetBucketLifecycleConfigurationCommand(req));
    const expiring = (lifecycle.Rules ?? []).filter(
      (r) => r.Status === 'Enabled' && (r.Expiration?.Days || r.NoncurrentVersionExpiration?.NoncurrentDays),
    );
    if (expiring.length) passes.push('A lifecycle rule expires old backups.');
    else failures.push('No enabled lifecycle rule expires old backups.');
  } catch (e) {
    failures.push(`No lifecycle rule on the backup bucket (${errorMessage(e)}).`);
  }
}

// WAL retention is a repository-side rule: the shipper enforces it with
// pg_archivecleanup, so there is no bucket setting to read for it.
const intervalRaw = process.env.WAL_BASE_BACKUP_INTERVAL_DAYS?.trim();
const baseIntervalDays =
  intervalRaw && /^[1-9][0-9]*$/.test(intervalRaw) ? Number(intervalRaw) : 7;
const retentionProblem = walRetentionProblem(
  process.env.WAL_ARCHIVE_RETENTION_DAYS,
  baseIntervalDays,
);
if (retentionProblem) failures.push(retentionProblem);
else passes.push(`Local WAL retention is ${process.env.WAL_ARCHIVE_RETENTION_DAYS?.trim()} days.`);

// The drill marker is written by deploy/restore-drill.sh on the host that ran
// it. On a separate recovery host this check belongs there too; a missing
// marker here is a warning, not a claim that no drill ever happened.
const markerPath =
  process.env.BACKUP_DRILL_MARKER?.trim() ||
  `${process.env.BACKUP_DIR?.trim() || './backups'}/restore-drill.last`;
let markerTime: Date | null = null;
try {
  markerTime = statSync(markerPath).mtime;
} catch {
  markerTime = null;
}
const drillProblem = drillMarkerProblem(markerTime, new Date(), markerPath);
if (drillProblem) warnings.push(drillProblem);
else passes.push(`Restore drill marker is current (${markerPath}).`);

// Live server state. Read-only: pg_settings and pg_stat_archiver.
const dbUrl = process.env.DATABASE_ADMIN_URL?.trim() || process.env.DATABASE_URL?.trim();
if (!dbUrl) {
  const message =
    'DATABASE_ADMIN_URL (or DATABASE_URL) is unset: cannot verify archive_mode, ' +
    'archive_command or WAL freshness.';
  if (process.env.NODE_ENV === 'production') failures.push(message);
  else skips.push(message);
} else {
  const client = new Client({
    connectionString: dbUrl,
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
  });
  try {
    await client.connect();
    const settingsResult = await client.query(
      "SELECT name, setting FROM pg_settings WHERE name IN " +
        "('archive_mode','archive_command','archive_timeout','wal_level')",
    );
    const settings = new Map<string, string>(
      settingsResult.rows.map((row: { name: string; setting: string }) => [row.name, row.setting]),
    );
    const archiver = await client.query(
      'SELECT last_archived_time, last_failed_time, failed_count FROM pg_stat_archiver',
    );
    const row = archiver.rows[0] as
      | { last_archived_time: Date | string | null; last_failed_time: Date | string | null; failed_count: string | number }
      | undefined;
    const archiveSettings: WalArchiveSettings = {
      archiveMode: settings.get('archive_mode') ?? '',
      archiveCommand: settings.get('archive_command') ?? '',
      archiveTimeoutSeconds: Number(settings.get('archive_timeout') ?? 'NaN'),
      walLevel: settings.get('wal_level') ?? '',
      lastArchivedAt: row?.last_archived_time ? new Date(row.last_archived_time) : null,
      lastFailedAt: row?.last_failed_time ? new Date(row.last_failed_time) : null,
      failedCount: row ? Number(row.failed_count) : undefined,
    };
    const archiveProblems = walArchiveProblems(archiveSettings);
    if (archiveProblems.length) failures.push(...archiveProblems);
    else passes.push('archive_mode is on, archive_command is set, and archived WAL is under an hour old.');
  } catch (e) {
    // A URL was supplied, so an unreachable or unreadable server is a real
    // failure rather than a skip. Only the absence of a URL is a skip outside
    // production, handled above.
    failures.push(`Cannot inspect PostgreSQL archive settings (${errorMessage(e)}).`);
  } finally {
    await client.end().catch(() => {});
  }
}

for (const p of passes) console.log(`ok    ${p}`);
for (const s of skips) console.log(`skip  ${s}`);
for (const w of warnings) console.log(`warn  ${w}`);
for (const f of failures) console.log(`FAIL  ${f}`);
if (failures.length) {
  console.log('\nSee "Operator setup" in docs/backup-and-restore.md.');
  process.exit(1);
}
console.log('\nBackup configuration is ready. Confirm with GET /cron/status after the next run.');
