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
const { clinicalBucket, clinicalEndpoint } = await import('./config.js');

describe('clinical object storage', () => {
  const previous = {
    NODE_ENV: process.env.NODE_ENV,
    S3_BUCKET: process.env.S3_BUCKET,
    BACKUP_S3_DEST: process.env.BACKUP_S3_DEST,
    S3_ENDPOINT: process.env.S3_ENDPOINT,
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

describe('a bucket somewhere other than AWS', () => {
  const previous = { NODE_ENV: process.env.NODE_ENV, S3_ENDPOINT: process.env.S3_ENDPOINT };

  after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('is unset by default, so production talks to AWS', () => {
    delete process.env.S3_ENDPOINT;
    process.env.NODE_ENV = 'production';
    assert.equal(clinicalEndpoint(), undefined);
  });

  it('lets the end-to-end suite point at its own bucket', () => {
    // Without one, every upload signs a PUT to s3.ca-central-1.amazonaws.com
    // and gets a 301, so encounter audio never once made the round trip in a
    // test — a recording could be opened and never filled with nothing
    // reporting a problem.
    process.env.NODE_ENV = 'test';
    process.env.S3_ENDPOINT = 'http://127.0.0.1:9000';
    assert.equal(clinicalEndpoint(), 'http://127.0.0.1:9000');
  });

  it('refuses to redirect patient documents in production', () => {
    // The privacy policy commits clinical objects to ca-central-1. A stray
    // variable in a production environment would send them to whatever host
    // it named, and nothing downstream would notice.
    process.env.NODE_ENV = 'production';
    process.env.S3_ENDPOINT = 'http://attacker.example';
    assert.throws(() => clinicalEndpoint(), /not permitted in production/);
  });
});
