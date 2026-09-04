import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  batchFileName,
  buildBatchFile,
  healthNumberValid,
  totalFeeCents,
  validateBatch,
  validateClaim,
  type OhipBatchInput,
  type OhipClaimInput,
} from './ohip.js';

/**
 * The claims file is bytes the ministry parses by column. These tests hold
 * the two properties that make the ledger trustworthy: every record is
 * exactly 79 characters, and the same claims produce the same bytes.
 */

const BATCH: OhipBatchInput = {
  batchDate: '20260904',
  batchSequence: 7,
  groupNumber: '0000',
  providerNumber: '123456',
  specialtyCode: '00',
  mohOfficeCode: 'P',
};

function claim(overrides: Partial<OhipClaimInput> = {}): OhipClaimInput {
  return {
    // Passes the mod-10 check: 9876543217.
    healthNumber: '9876543217',
    versionCode: 'AB',
    patientDob: '1980-01-31',
    paymentProgram: 'HCP',
    payee: 'P',
    items: [
      { feeCode: 'A007A', feeCents: 3745, services: 1, serviceDate: '2026-09-04', diagnosticCode: '250' },
    ],
    ...overrides,
  };
}

describe('healthNumberValid', () => {
  it('accepts a number whose check digit balances', () => {
    assert.equal(healthNumberValid('9876543217'), true);
  });

  it('rejects a transposition — the error the check digit exists to catch', () => {
    assert.equal(healthNumberValid('8976543217'), false);
  });

  it('rejects wrong lengths and non-digits outright', () => {
    assert.equal(healthNumberValid('123456789'), false);
    assert.equal(healthNumberValid('12345678901'), false);
    assert.equal(healthNumberValid('98765A3217'), false);
  });
});

describe('validateClaim', () => {
  it('passes a well-formed claim', () => {
    assert.deepEqual(validateClaim(claim()), []);
  });

  it('names every defect instead of stopping at the first', () => {
    const issues = validateClaim(
      claim({
        healthNumber: '123',
        versionCode: 'abc',
        items: [{ feeCode: 'X07', feeCents: -5, services: 0, serviceDate: 'yesterday' }],
      }),
    );
    assert.ok(issues.length >= 5, `expected several issues, got: ${issues.join(' | ')}`);
  });

  it('refuses an empty claim — a header with no items bills nothing', () => {
    assert.ok(validateClaim(claim({ items: [] })).some((i) => /at least one/.test(i)));
  });

  it('catches a failing check digit, not just a malformed number', () => {
    assert.ok(
      validateClaim(claim({ healthNumber: '9876543212' })).some((i) => /check digit/.test(i)),
    );
  });
});

describe('validateBatch', () => {
  it('passes real provider particulars', () => {
    assert.deepEqual(validateBatch(BATCH), []);
  });

  it('refuses a provider number that is not six digits', () => {
    assert.ok(validateBatch({ ...BATCH, providerNumber: '12345' }).length > 0);
  });
});

describe('buildBatchFile', () => {
  it('emits 79-character records, CR/LF terminated, every line', () => {
    const content = buildBatchFile(BATCH, [claim(), claim()]);
    assert.ok(content.endsWith('\r\n'));
    const lines = content.split('\r\n').slice(0, -1);
    for (const line of lines) {
      assert.equal(line.length, 79, `record not 79 chars: "${line}"`);
    }
  });

  it('lays out header, one HEH per claim, one HET per item, one trailer', () => {
    const two = claim({
      items: [
        { feeCode: 'A007A', feeCents: 3745, services: 1, serviceDate: '2026-09-04' },
        { feeCode: 'K030A', feeCents: 4000, services: 2, serviceDate: '2026-09-04', diagnosticCode: '250' },
      ],
    });
    const lines = buildBatchFile(BATCH, [claim(), two]).split('\r\n').slice(0, -1);
    assert.deepEqual(
      lines.map((l) => l.slice(0, 3)),
      ['HEB', 'HEH', 'HET', 'HEH', 'HET', 'HET', 'HEE'],
    );
  });

  it('writes the batch identification and provider into the header', () => {
    const header = buildBatchFile(BATCH, [claim()]).split('\r\n')[0]!;
    assert.equal(header.slice(0, 6), 'HEBV03');
    assert.equal(header.slice(6, 7), 'P');
    assert.equal(header.slice(7, 19), '202609040007');
    assert.equal(header.slice(25, 29), '0000');
    assert.equal(header.slice(29, 35), '123456');
    assert.equal(header.slice(35, 37), '00');
  });

  it('writes the patient columns where the ministry reads them', () => {
    const heh = buildBatchFile(BATCH, [claim()]).split('\r\n')[1]!;
    assert.equal(heh.slice(0, 3), 'HEH');
    assert.equal(heh.slice(3, 13), '9876543217');
    assert.equal(heh.slice(13, 15), 'AB');
    assert.equal(heh.slice(15, 23), '19800131');
    assert.equal(heh.slice(31, 34), 'HCP');
    assert.equal(heh.slice(34, 35), 'P');
  });

  it('zero-fills the money and count columns', () => {
    const het = buildBatchFile(BATCH, [claim()]).split('\r\n')[2]!;
    assert.equal(het.slice(0, 3), 'HET');
    assert.equal(het.slice(3, 8), 'A007A');
    assert.equal(het.slice(10, 16), '003745');
    assert.equal(het.slice(16, 18), '01');
    assert.equal(het.slice(18, 26), '20260904');
    assert.equal(het.slice(26, 30), '250 ');
  });

  it('counts headers and items in the trailer', () => {
    const two = claim({
      items: [
        { feeCode: 'A007A', feeCents: 3745, services: 1, serviceDate: '2026-09-04' },
        { feeCode: 'K030A', feeCents: 4000, services: 2, serviceDate: '2026-09-04' },
      ],
    });
    const lines = buildBatchFile(BATCH, [claim(), two]).split('\r\n').slice(0, -1);
    const trailer = lines.at(-1)!;
    assert.equal(trailer.slice(0, 3), 'HEE');
    assert.equal(trailer.slice(3, 7), '0002');
    assert.equal(trailer.slice(7, 11), '0000');
    assert.equal(trailer.slice(11, 15), '0003');
  });

  it('counts reciprocal claims in the RMB column the ministry reconciles', () => {
    // A trailer that says 0000 RMB while the body carries one is a batch edit
    // reject days after the visit — exactly the class of error the counts exist
    // to catch at upload time.
    const rmb = claim({ paymentProgram: 'RMB' });
    const lines = buildBatchFile(BATCH, [claim(), rmb, claim()]).split('\r\n').slice(0, -1);
    const trailer = lines.at(-1)!;
    assert.equal(trailer.slice(3, 7), '0003', 'all claims count as headers');
    assert.equal(trailer.slice(7, 11), '0001', 'the RMB claim must be counted');
  });

  it('is deterministic — the ledger hash has to mean something', () => {
    const a = buildBatchFile(BATCH, [claim()]);
    const b = buildBatchFile(BATCH, [claim()]);
    assert.equal(a, b);
  });

  it('refuses to build a file from an invalid claim', () => {
    assert.throws(
      () => buildBatchFile(BATCH, [claim({ healthNumber: '123' })]),
      /invalid claim 1/,
    );
  });

  it('refuses to build an empty file', () => {
    assert.throws(() => buildBatchFile(BATCH, []), /no claims/);
  });
});

describe('totals and naming', () => {
  it('totals fees across claims and items', () => {
    const two = claim({
      items: [
        { feeCode: 'A007A', feeCents: 3745, services: 1, serviceDate: '2026-09-04' },
        { feeCode: 'K030A', feeCents: 4000, services: 2, serviceDate: '2026-09-04' },
      ],
    });
    assert.equal(totalFeeCents([claim(), two]), 3745 + 3745 + 4000);
  });

  it('names the file after the provider and the batch identification', () => {
    assert.equal(batchFileName(BATCH), 'HG123456.202609040007.txt');
  });
});
