import { expect, it } from 'vitest';
import type { VisitAccountRow } from './api/database.types';
import { firstReportSummary, firstReportCsv } from './firstReports';

const visit: VisitAccountRow = {
  patient: '=Synthetic Patient',
  patientId: 'chart-id',
  noteId: 'secret-note',
  appointmentId: null,
  accountId: 'account',
  day: '2026-01-10',
  revision: 2,
  stage: 'paid',
  reference: 'TEST-1',
  reason: 'private reason',
  reviewMs: 0,
  age: 1,
  amount: 6200,
  paid: 6200,
  firstReport: { channel: 'partner', status: 'rejected', paidCents: 5000 },
};
const range = { from: '2026-01-01', through: '2026-02-14' };

it('separates fees paid as billed from adjusted payments and rejected services', () => {
  const summary = firstReportSummary({
    items: [
      visit,
      { ...visit, paid: 3000, firstReport: { channel: 'partner', status: 'paid', paidCents: 6200 } },
      { ...visit, paid: 6200, firstReport: { channel: 'partner', status: 'adjusted', paidCents: 6100 } },
      { ...visit, paid: 0, firstReport: { channel: 'partner', status: 'pending', paidCents: null } },
      { ...visit, paid: 0, firstReport: { channel: 'ohip', status: 'rejected', paidCents: 0 } },
      { ...visit, firstReport: undefined },
    ],
    more: false,
  })!;
  expect(summary.totals).toEqual([
    {
      channel: 'ohip',
      month: '',
      pending: 0,
      decided: 1,
      rejected: 1,
      paidAsBilled: 0,
      firstCents: 0,
      currentCents: 0,
    },
    {
      channel: 'partner',
      month: '',
      pending: 1,
      decided: 3,
      rejected: 1,
      paidAsBilled: 1,
      firstCents: 17300,
      currentCents: 15400,
    },
  ]);
  expect(firstReportCsv(summary.months, range)).toContain('partner,1,3,2,1,1,17300,15400,-1900');
});

it('exports one row per service month and channel without any chart or report text', () => {
  const summary = firstReportSummary({
    items: [
      visit,
      {
        ...visit,
        day: '2026-02-01',
        paid: 0,
        firstReport: { channel: 'partner', status: 'pending', paidCents: null },
      },
    ],
    more: false,
  })!;
  expect(summary.totals).toHaveLength(1);
  expect(firstReportCsv(summary.months, range).split('\r\n').slice(1)).toEqual([
    '2026-01-01,2026-02-14,2026-02,partner,1,0,0,0,0,,,',
    '2026-01-01,2026-02-14,2026-01,partner,0,1,0,0,1,5000,6200,1200',
    '',
  ]);
  expect(() => firstReportCsv(summary.months, { ...range, from: '=test' })).toThrow();
  expect(() => firstReportCsv([{ ...summary.months[0], month: '2026-01,=test' }], range)).toThrow();
});

it('withholds incomplete populations and ignores non-reportable rows', () => {
  expect(firstReportSummary({ items: [visit], more: true })).toBeNull();
  expect(firstReportSummary({ items: [{ ...visit, firstReport: undefined }], more: false })?.totals).toEqual(
    [],
  );
});
