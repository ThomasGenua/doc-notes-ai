import { compareBatch, compareBook } from './ohip-qualification.js';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkFees, readImport, scheduleFor, settle } from './ohip-schedule.js';
import { readWorksheet, template } from './ohip-worksheet.js';
import { validateBatch, validateClaim, buildBatchFile, type OhipClaimInput } from './ohip.js';

const schedule = {
  from: '2028-01-01',
  through: '2028-02-29',
  source: 'Synthetic rates',
  codes: [
    {
      code: 'A007A',
      description: 'Synthetic assessment',
      unitCents: 1000,
      maxUnits: 3,
      requires: ['referral', 'diagnosis', 'admission', 'location', 'facility'],
      excludes: ['K030A'],
      requirements: ['Document necessity'],
    },
    { code: 'K030A', description: 'Synthetic service' },
  ],
  diagnoses: [{ code: '250', description: 'Test' }],
};
const claim: OhipClaimInput = {
  healthNumber: '9876543217',
  versionCode: 'AB',
  patientDob: '1980-01-01',
  paymentProgram: 'HCP',
  payee: 'P',
  referringProviderNumber: '123456',
  facilityNumber: 'AAAA',
  admissionDate: '2028-01-01',
  serviceLocation: 'ABC',
  items: [
    { feeCode: 'A007A', services: 2, serviceDate: '2028-02-29', diagnosticCode: '250', feeCents: 2000 },
  ],
};
const second = { feeCode: 'K030A', feeCents: 200, services: 1, serviceDate: '2028-02-29' };
const provider = {
  providerNumber: '123456',
  groupNumber: '0000',
  specialtyCode: '00',
  mohOfficeCode: 'P',
  batchSequence: 1,
  batchDate: '20280229',
};
const current = readImport([schedule], null, 'practice').windows;
describe('offline OHIP checks', () => {
  it('detects truncated files, altered line endings and trailing bytes without printing chart data', () => {
    const fixture = { synthetic: true, batch: provider, claims: [claim] };
    const expected = Buffer.from(buildBatchFile(provider, [claim]));
    const good = compareBatch(fixture, expected);
    assert.equal(good.matches, true);
    assert.equal(good.firstDifferentByte, null);
    assert.ok(!JSON.stringify(good).includes(claim.healthNumber));
    assert.equal(compareBatch(fixture, expected.subarray(0, -1)).firstDifferentByte, expected.length);
    assert.equal(
      compareBatch(fixture, Buffer.concat([expected, Buffer.from(' ')])).firstDifferentByte,
      expected.length + 1,
    );
    assert.equal(
      compareBatch(fixture, Buffer.from(expected.toString().replaceAll('\r\n', '\n'))).matches,
      false,
    );
    assert.throws(() => compareBatch({ ...fixture, synthetic: false }, expected));
    assert.throws(() => compareBatch({ ...fixture, claims: [{ ...claim, unknown: 'data' }] }, expected));
  });
  it('compares normalized fee books to an independently supplied digest', () => {
    const initial = compareBook([schedule]);
    assert.equal(initial.matches, null);
    assert.equal(compareBook(current, initial.checksum).matches, true);
    assert.equal(compareBook([{ ...schedule, resubmitDays: 1 }], initial.checksum).matches, false);
    assert.throws(() => compareBook([schedule], ''));
  });
});
describe('local fee book', () => {
  it('matches inclusive dates, invalidates old approvals and rejects overlapping or ambiguous rates', () => {
    const book = { windows: current, version: '1' };
    assert.equal(scheduleFor(book, '2028-01-01')?.source, schedule.source);
    assert.equal(scheduleFor(book, '2028-02-29')?.source, schedule.source);
    assert.equal(scheduleFor(book, '2028-03-01'), undefined);
    assert.notEqual(
      readImport([schedule], '1', 'practice').hash,
      readImport([schedule], '2', 'practice').hash,
    );
    for (const raw of [
      [schedule, { ...schedule, from: schedule.through }],
      [{ ...schedule, through: '2027-01-01' }],
      [{ ...schedule, codes: [...schedule.codes, ...schedule.codes] }],
      [{ ...schedule, codes: [{ ...schedule.codes[0], unitCents: 1.2 }] }],
    ])
      assert.throws(() => readImport(raw, null, 'practice'), /fee book/);
  });
  it('checks unit fees, limits, conflicts and all prerequisites and keeps variable fees manual', () => {
    const date = '2028-02-29';
    assert.deepEqual(checkFees(claim, current[0], true, date), {
      issues: [],
      checklist: ['A007A · Document necessity'],
    });
    const item = { ...claim.items[0]!, diagnosticCode: '', services: 4 };
    const invalid = {
      ...claim,
      referringProviderNumber: '',
      facilityNumber: '',
      admissionDate: null,
      serviceLocation: '',
      items: [item, second, second],
    };
    const issues = checkFees(invalid, current[0], true, '2028-02-28').issues.join(' ');
    for (const msg of [
      'Duplicate',
      'future',
      'unit limit',
      'conflicts',
      'diagnosis',
      'admission',
      'location',
      'referral',
      'facility',
      'dated rate',
    ])
      assert.ok(issues.includes(msg), msg);
    assert.equal(checkFees(claim, undefined, true, date).issues.length, 1);
    assert.deepEqual(checkFees({ ...claim, items: [second] }, current[0], true, date).issues, []);
    assert.deepEqual(checkFees(claim, undefined, false, date).issues, []);
  });
  it('rejects impossible dates, wrong types, truncated columns and overflowing trailers', () => {
    assert.ok(validateBatch({ ...provider, batchDate: '20280230' }).length);
    for (const input of [
      { items: undefined },
      { items: [null] },
      { items: [{ ...second, serviceDate: '2027-02-29' }] },
      { serviceLocation: 'ABC\r' },
      { patientDob: '2028-03-01' },
      { admissionDate: '2028-03-01' },
      { facilityNumber: 1234 },
    ]) {
      assert.ok(validateClaim({ ...claim, ...input } as OhipClaimInput).length);
    }
    assert.throws(
      () => buildBatchFile(provider, Array(102).fill({ ...claim, items: Array(99).fill(second) })),
      /trailer/,
    );
  });
});
describe('line reconciliation', () => {
  it('binds each revised worksheet row to its prior payment and skips unchanged claims', () => {
    const entries = [1, 2, 3].map((position) => ({
      name: 'batch-uuid',
      position,
      note_id: 'private-note',
      items: claim.items,
      reportId: String(100 + position),
      previous: [{ feeCode: 'A007A', status: 'paid' as const, paidCents: 2000, reason: '' }],
    }));
    const csv = template(entries);
    assert.ok(csv.startsWith('payment_version,claim,line,'));
    assert.ok(!csv.includes('private-note') && !csv.includes('batch-uuid'));
    assert.deepEqual(readWorksheet(csv, entries), []);
    const updated = csv.replace('paid,2000,', 'adjusted,1500,AD').replace('paid,2000,', 'adjusted,2100,AD');
    assert.deepEqual(
      readWorksheet(updated, entries).map((r) => [r.claim.position, r.paid]),
      [
        [1, 1500],
        [2, 2100],
      ],
    );
    for (const changes of [{ name: 'other-batch' }, { reportId: 'new-report' }]) {
      assert.throws(
        () =>
          readWorksheet(
            updated,
            entries.map((c) => ({ ...c, ...changes })),
          ),
        /row/,
      );
    }
    assert.throws(() => readWorksheet(updated.replace('payment_version,', 'batch,'), entries), /worksheet/);
    assert.throws(
      () => readWorksheet(updated.replace('adjusted,1500,AD', 'rejected,0,EX'), entries),
      /unchanged/,
    );
  });
  it('fits 9,900 revised services with the longest allowed values in the worksheet limit', () => {
    const entries = Array.from({ length: 100 }, (_, i) => ({
      name: 'batch-uuid',
      position: i + 1,
      note_id: 'private-note',
      items: Array(99).fill({ ...second, feeCents: 999999 }),
      reportId: String(i + 1),
      previous: Array(99).fill({
        feeCode: second.feeCode,
        status: 'adjusted',
        paidCents: 999999,
        reason: 'ABCDEFGHIJKL',
      }),
    }));
    const file = template(entries);
    assert.ok(Buffer.byteLength(file) < 1024 * 1024);
    assert.equal(readWorksheet(file.replace('adjusted,999999', 'adjusted,999998'), entries).length, 1);
  });
  it('rejects mismatched dispositions and leaves adjusted payments out of the correction', () => {
    const paid = { feeCode: 'A007A', status: 'paid' as const, paidCents: 2000, reason: '' };
    for (const line of [
      { ...paid, feeCode: 'K030A' },
      { ...paid, paidCents: 1999 },
      { ...paid, status: 'adjusted' as const },
      { ...paid, status: 'rejected' as const, reason: 'AA' },
    ])
      assert.throws(() => settle(claim.items, [line]), /each service/);
    assert.deepEqual(
      settle(
        [...claim.items, second],
        [
          { ...paid, status: 'adjusted', paidCents: 1900, reason: 'AD' },
          { feeCode: second.feeCode, status: 'rejected', paidCents: 0, reason: 'AB' },
        ],
      ),
      { paid: 1900, rejected: [second] },
    );
  });
  it('refuses malformed, reordered identities and repeats without echoing data, permits distinct claims in any order', () => {
    const entries = [
      { name: 'synthetic-id', position: 1, note_id: 'n', items: claim.items },
      { name: 'synthetic-id', position: 2, note_id: 'm', items: [second] },
    ];
    const [head, a, b] = template(entries)
      .replace('2000,,,', '2000,paid,2000,')
      .replace('200,,,', '200,adjusted,120,AD')
      .split('\r\n');
    assert.equal(readWorksheet([head, b, a].join('\n'), entries).length, 2);
    for (const bad of [
      a + ',secret',
      a!.replace('synthetic-id', 'secret'),
      a!.replace('2000,paid', '2001,paid'),
      a!.replace('paid,2000', 'paid,2e3'),
      a + '\n' + a,
    ]) {
      assert.throws(
        () => readWorksheet(head + '\n' + bad, entries),
        (e: Error) => e.message.includes('row') && !e.message.includes('secret'),
      );
    }
  });
});
