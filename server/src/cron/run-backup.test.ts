import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { backupConfigProblems, backupPlaintextRefusal } from './run-backup.js';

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

const BACKUP_VARS = [
  'NODE_ENV',
  'BACKUP_AGE_RECIPIENT',
  'BACKUP_ALLOW_PLAINTEXT',
  'BACKUP_ALLOW_LOCAL_ONLY',
  'BACKUP_KEEP_DUMPS',
  'BACKUP_S3_DEST',
  'BACKUP_S3_EXPECTED_BUCKET_OWNER',
  'S3_BUCKET',
  'S3_EXPECTED_BUCKET_OWNER',
] as const;

function problemsWith(vars: Partial<Record<(typeof BACKUP_VARS)[number], string>>): string[] {
  const prior = Object.fromEntries(BACKUP_VARS.map((k) => [k, process.env[k]]));
  for (const k of BACKUP_VARS) {
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try {
    return backupConfigProblems();
  } finally {
    for (const k of BACKUP_VARS) {
      if (prior[k] === undefined) delete process.env[k];
      else process.env[k] = prior[k];
    }
  }
}

const RECIPIENT = 'age1' + 'q'.repeat(58);
const READY = {
  NODE_ENV: 'production',
  BACKUP_AGE_RECIPIENT: RECIPIENT,
  BACKUP_S3_DEST: 's3://gptdoc-backups/prod',
  BACKUP_S3_EXPECTED_BUCKET_OWNER: '222222222222',
  S3_BUCKET: 'gptdoc-clinical',
  S3_EXPECTED_BUCKET_OWNER: '111111111111',
};

describe('backup configuration problems', () => {
  it('accepts an encrypted, second-account production configuration', () => {
    assert.deepEqual(problemsWith(READY), []);
  });

  it('refuses a local-only production backup unless the exception is recorded', () => {
    const { BACKUP_S3_DEST: _dest, ...local } = READY;
    assert.match(problemsWith(local).join(' '), /BACKUP_S3_DEST is required/);
    assert.deepEqual(problemsWith({ ...local, BACKUP_ALLOW_LOCAL_ONLY: 'true' }), []);
  });

  it('allows a local-only development dump', () => {
    assert.deepEqual(problemsWith({ BACKUP_AGE_RECIPIENT: RECIPIENT }), []);
  });

  it('names a pasted private key as a private key', () => {
    const problems = problemsWith({ ...READY, BACKUP_AGE_RECIPIENT: 'AGE-SECRET-KEY-1ABC' });
    assert.match(problems.join(' '), /PRIVATE key/);
  });

  it('rejects a recipient that is not an age public key', () => {
    assert.match(problemsWith({ ...READY, BACKUP_AGE_RECIPIENT: 'age1typo' }).join(' '), /not an age public key/);
  });

  it('names a post-quantum recipient and says how to generate one the image can encrypt to', () => {
    const pq = 'age1pq1' + 'q'.repeat(1900);
    const problems = problemsWith({ ...READY, BACKUP_AGE_RECIPIENT: pq }).join(' ');
    assert.match(problems, /post-quantum age recipient/);
    assert.match(problems, /age-keygen -pq=false/);
  });

  it('refuses a backup account that is the clinical account', () => {
    const problems = problemsWith({ ...READY, BACKUP_S3_EXPECTED_BUCKET_OWNER: '111111111111' });
    assert.match(problems.join(' '), /separate AWS account/);
  });

  it('requires a well-formed backup account id in production', () => {
    const { BACKUP_S3_EXPECTED_BUCKET_OWNER: _owner, ...unpinned } = READY;
    assert.match(problemsWith(unpinned).join(' '), /required in production/);
    assert.match(
      problemsWith({ ...READY, BACKUP_S3_EXPECTED_BUCKET_OWNER: '1234' }).join(' '),
      /twelve-digit/,
    );
  });

  it('refuses the clinical bucket as the backup destination', () => {
    const problems = problemsWith({ ...READY, BACKUP_S3_DEST: 's3://gptdoc-clinical/backups' });
    assert.match(problems.join(' '), /must not be the clinical S3_BUCKET/);
  });

  it('accepts a whole number of retention days and refuses anything else', () => {
    assert.deepEqual(problemsWith(READY), [], 'unset keeps every dump');
    assert.deepEqual(problemsWith({ ...READY, BACKUP_KEEP_DUMPS: '30' }), []);
    for (const bad of ['0', '-7', '30.5', 'thirty', '7d']) {
      assert.match(
        problemsWith({ ...READY, BACKUP_KEEP_DUMPS: bad }).join(' '),
        /BACKUP_KEEP_DUMPS must be a whole number of days/,
        bad,
      );
    }
  });
});
