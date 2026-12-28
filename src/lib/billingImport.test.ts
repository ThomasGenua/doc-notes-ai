import { describe, it, expect } from 'vitest';
import { auditExample, latestServices, AuditInputError } from './ontarioAudit';
import { readExport, convertExport, comparePayment } from './billingImport';

const sample = auditExample('2026-03-31').services.replace(/\r/g, '');
const row = sample.split('\n').find((s) => s.startsWith('V-0002,M-01AB') && s.includes('X100A'))!;
const base = latestServices(sample).get('V-0002/1')!;
const newer = row.replace('FFS,1,1', 'FFS,1,2').replace('adjusted,3500,AD', 'paid,4000,');
const snapshot = (value: string) => latestServices(sample.split('\n')[0] + '\n' + value);
const raw =
  '\uFEFFencounter;membercode;DOS;model;line;version;Fee code;qty;duration;charge;status;payment;reasoncode;ra;unused\r\n' +
  'V-0002;M-01AB;"13/03/2026";FFS;1;1;X100A;1;10;$40;partial;35.0;AD;R-0AA0;"a;""b""\r\nc"';
describe('coded service import', () => {
  it('discards unused fields and normalizes explicit dates and dollars', () => {
    const sheet = readExport(raw);
    expect(convertExport(sheet, sheet.mapping, 'DD/MM/YYYY', true)).toBe(sample.split('\n')[0] + '\n' + row);
    const tsv = readExport(sample.replace(/,/g, '\t'));
    expect(convertExport(tsv, tsv.mapping, 'YYYY-MM-DD', false)).toBe(sample.trim());
  });
  it('rejects ambiguous money, invalid days, duplicate columns, raw IDs, formulas and broken quoting', () => {
    for (const data of [
      raw.replace('35.0', '35.001'),
      raw.replace('13/03', '31/02'),
      raw.replace('encounter', 'DOS'),
      raw.replace('M-01AB', 'M-1234567890'),
      raw.replace('X100A', '=bad'),
      raw.slice(0, -1),
      raw + ';overflow',
    ]) {
      expect(() => {
        const s = readExport(data);
        convertExport(s, s.mapping, 'DD/MM/YYYY', true);
      }).toThrow(AuditInputError);
    }
    const s = readExport(raw);
    expect(() => convertExport(s, { ...s.mapping, line: s.mapping.revision }, 'DD/MM/YYYY', true)).toThrow();
  });
  it('only credits a newer matching payment with remittance, and includes reversals', () => {
    expect(comparePayment(base, snapshot(newer + '\n' + row))).toMatchObject({
      state: 'matched',
      change: 500,
    });
    expect(
      comparePayment(base, snapshot(newer.replace('4000,paid,4000,', '4000,adjusted,5000,AD'))),
    ).toMatchObject({ state: 'matched', change: 500 });
    expect(comparePayment(base, snapshot(newer.replace(/paid,4000,,R-0AA0/, 'void,0,,')))).toMatchObject({
      state: 'matched',
      change: -3500,
    });
    expect(comparePayment(base, snapshot(newer.replace('R-0AA0', ''))).state).toBe('pending');
    expect(comparePayment(base, snapshot(newer.replace('M-01AB', 'M-01AC'))).state).toBe('conflict');
    expect(comparePayment(base, snapshot(row)).state).toBe('older');
    expect(comparePayment(base, new Map()).state).toBe('absent');
  });
});
