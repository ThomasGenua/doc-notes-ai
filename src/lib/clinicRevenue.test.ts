import { expect, it } from 'vitest';
import { periodCsv, torontoMonth } from './ohipPeriod';
import { mapPartnerTable, readPartnerTable } from './ohipVendor';
import { findCue, unmatchedMeasures } from './specialtyReview';
import type { OntarioSummary } from './api/database.types';

const summary: OntarioSummary = {
  month: '2026-01',
  bank: {
    first: 6400,
    adjustments: -600,
    unmatched: 0,
    openReports: 0,
    deposits: 5800,
    allocated: 5800,
    variances: 0,
    reversed: 1,
  },
  services: { billed: 6500, paid: 5800, pending: 0, corrections: 1, visits: 2 },
  programs: [{ program: 'premium', expected: 100, actual: 95 }],
};
it('exports only numeric close figures with separate dates and signed movement amounts', () => {
  const bank = { ...summary.bank, privateReference: 'SECRET' };
  const csv = periodCsv({ ...summary, bank }, 2);
  expect(csv).not.toMatch(/privateReference|SECRET/);
  expect(csv).toContain('2026-01,2,payments,adjustments,-600,');
  expect(csv).toContain('2026-01,2,premium,actual,95,');
  expect(csv).toContain('2026-01,2,service_dates,visits,,2');
  expect(() => periodCsv({ ...summary, month: '=bad' })).toThrow();
  expect(() => periodCsv({ ...summary, bank: { ...bank, first: NaN } })).toThrow();
  expect(torontoMonth(new Date('2026-03-01T04:00:00Z'))).toEqual('2026-02');
});
const columns = {
  batch: 'Key',
  claim: 'Visit',
  line: 'Line',
  fee: 'Fee',
  billed_cents: 'Billed',
  outcome: 'Status',
  paid_cents: 'Paid',
  reason: 'Reason',
};
const file =
  'Ignored,Visit,Line,Key,Fee,Billed,Status,Paid,Reason\r\nSECRET,1,3,v1,A007A,29.99,ADJUSTED,19.20,AD\r\n';
it('maps exact vendor columns into a versioned worksheet without copying the rest of the file', () => {
  const table = readPartnerTable(file.replace(/,/g, '\t'));
  const csv = mapPartnerTable(table, columns, 'cad', true);
  expect(csv).toBe(
    'payment_version,claim,line,fee,billed_cents,outcome,paid_cents,reason\r\nv1,1,3,A007A,2999,adjusted,1920,AD\r\n',
  );
  expect(() => mapPartnerTable(table, columns, 'cents', true)).toThrow();
  expect(() => mapPartnerTable(table, { ...columns, line: 'Visit' }, 'cad', true)).toThrow();
  expect(() => readPartnerTable(file.replace('Billed', 'Paid'))).toThrow();
  expect(() =>
    mapPartnerTable(readPartnerTable(file.replace('19.20', '1e3')), columns, 'cad', true),
  ).toThrow();
});
it('points to exact source positions and leaves every specialty decision to the user', () => {
  const note = 'At home 10 mg daily. Office weight 22.5 kg. Follow-up 3 mL.';
  expect(unmatchedMeasures(note, '10mg daily and 3 mL')).toEqual([
    { value: '22.5 kg', offset: note.indexOf('22.5') },
  ]);
  expect(unmatchedMeasures(note, '')).toEqual([]);
  expect(findCue('Lesion on forearm', 'lesion')?.start).toEqual(0);
  expect(findCue('Follow up in two weeks', 'complications')).toBeNull();
  expect(findCue('Review glucose readings', 'monitoring')).toBeTruthy();
});
