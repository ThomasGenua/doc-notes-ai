/**
 * Read-only check that backups will be encrypted, off-machine and in a
 * separate account, before the nightly job finds out the hard way.
 *
 *   npm run backup:check               # configuration only
 *   npm run backup:check -- --live     # also inspect the bucket with S3 reads
 *
 * --live never writes: an object-locked probe object could not be deleted.
 * The first real backup is what proves PutObject works. Prints no secrets.
 */
import { execFileSync } from 'node:child_process';
import {
  GetBucketLifecycleConfigurationCommand,
  GetBucketLocationCommand,
  GetBucketVersioningCommand,
  GetObjectLockConfigurationCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { backupBucketName, backupConfigProblems } from '../src/cron/run-backup.js';

const live = process.argv.includes('--live');
const failures = backupConfigProblems();
const passes: string[] = [];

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
  passes.push(`BACKUP_S3_DEST is set (run with --live to inspect the bucket).`);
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

for (const p of passes) console.log(`ok    ${p}`);
for (const f of failures) console.log(`FAIL  ${f}`);
if (failures.length) {
  console.log('\nSee "Operator setup" in docs/backup-and-restore.md.');
  process.exit(1);
}
console.log('\nBackup configuration is ready. Confirm with GET /cron/status after the next run.');
