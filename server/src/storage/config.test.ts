process.env.DATABASE_URL ??= 'postgres://gptdoc_api@localhost:5432/gptdoc';
process.env.JWT_SIGNING_KEY ??= 'test-signing-key-that-is-long-enough';

import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';

/**
 * `./config.js` imports the process-wide boot schema. That schema refuses to
 * load without DATABASE_URL and a 32-byte JWT_SIGNING_KEY, so those have to
 * be in the environment before the config module is evaluated. A static
 * import would run first (ESM hoists it above the assignments above) and is
 * what turned this file into a red suite of its own in CI.
 */
const { clinicalBucket } = await import('./config.js');

describe('clinical object storage', () => {
  const previous = {
    NODE_ENV: process.env.NODE_ENV,
    S3_BUCKET: process.env.S3_BUCKET,
    BACKUP_S3_DEST: process.env.BACKUP_S3_DEST,
  };

  after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('refuses to share a bucket with backups', () => {
    process.env.NODE_ENV = 'development';
    process.env.S3_BUCKET = 'clinic-files';
    process.env.BACKUP_S3_DEST = 's3://clinic-files/backups';
    assert.throws(() => clinicalBucket(), /must not be the same bucket/);
  });

  it('uses the dedicated clinical bucket', () => {
    process.env.NODE_ENV = 'development';
    process.env.S3_BUCKET = 'gptdoc-clinical';
    process.env.BACKUP_S3_DEST = 's3://gptdoc-backups/prod';
    assert.equal(clinicalBucket(), 'gptdoc-clinical');
  });
});
