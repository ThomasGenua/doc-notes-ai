import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { backupPlaintextRefusal } from './run-backup.js';

describe('backup plaintext refusal', () => {
  it('allows a dump when an age recipient is set', () => {
    const priorRecipient = process.env.BACKUP_AGE_RECIPIENT;
    const priorEnv = process.env.NODE_ENV;
    process.env.BACKUP_AGE_RECIPIENT = 'age1testrecipient';
    process.env.NODE_ENV = 'production';
    try {
      assert.equal(backupPlaintextRefusal(), null);
    } finally {
      if (priorRecipient === undefined) delete process.env.BACKUP_AGE_RECIPIENT;
      else process.env.BACKUP_AGE_RECIPIENT = priorRecipient;
      if (priorEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = priorEnv;
    }
  });

  it('refuses plaintext PHI in production without a documented exception', () => {
    const priorRecipient = process.env.BACKUP_AGE_RECIPIENT;
    const priorAllow = process.env.BACKUP_ALLOW_PLAINTEXT;
    const priorEnv = process.env.NODE_ENV;
    delete process.env.BACKUP_AGE_RECIPIENT;
    delete process.env.BACKUP_ALLOW_PLAINTEXT;
    process.env.NODE_ENV = 'production';
    try {
      assert.match(backupPlaintextRefusal() ?? '', /BACKUP_AGE_RECIPIENT/);
    } finally {
      if (priorRecipient === undefined) delete process.env.BACKUP_AGE_RECIPIENT;
      else process.env.BACKUP_AGE_RECIPIENT = priorRecipient;
      if (priorAllow === undefined) delete process.env.BACKUP_ALLOW_PLAINTEXT;
      else process.env.BACKUP_ALLOW_PLAINTEXT = priorAllow;
      if (priorEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = priorEnv;
    }
  });

  it('honours BACKUP_ALLOW_PLAINTEXT as a recorded exception', () => {
    const priorRecipient = process.env.BACKUP_AGE_RECIPIENT;
    const priorAllow = process.env.BACKUP_ALLOW_PLAINTEXT;
    const priorEnv = process.env.NODE_ENV;
    delete process.env.BACKUP_AGE_RECIPIENT;
    process.env.BACKUP_ALLOW_PLAINTEXT = 'true';
    process.env.NODE_ENV = 'production';
    try {
      assert.equal(backupPlaintextRefusal(), null);
    } finally {
      if (priorRecipient === undefined) delete process.env.BACKUP_AGE_RECIPIENT;
      else process.env.BACKUP_AGE_RECIPIENT = priorRecipient;
      if (priorAllow === undefined) delete process.env.BACKUP_ALLOW_PLAINTEXT;
      else process.env.BACKUP_ALLOW_PLAINTEXT = priorAllow;
      if (priorEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = priorEnv;
    }
  });
});
