import { describe, expect, it } from 'vitest';
import { IMPORT_COLUMNS, parseAppointmentCsv, validateImportRow } from './appointmentImport';

const header = IMPORT_COLUMNS.join(',');
const csv = (line: string) => `${header}\r\n${line}\r\n`;
const line = 'book:1,,Synthetic Patient,2026-11-04T09:00:00-05:00,30,follow-up,';
const row = () => parseAppointmentCsv(csv(line))[0];

describe('appointment CSV', () => {
  it('accepts UTF-8 BOM, CRLF, quoted commas, newlines and escaped quotes without interpreting formulas', () => {
    const [parsed] = parseAppointmentCsv(`\uFEFF${csv(line.slice(0, -1) + ',"=not a formula, ""quoted""\ntext"')}`);
    expect(parsed.notes).toBe('=not a formula, "quoted"\ntext');
    expect(parsed.patient_id).toBe('');
    expect(parsed.row_number).toBe(2);
  });
  it.each([
    'name,date\nExample,2026-11-04',
    `${header}\n${line}"`,
    `${header}\n"unclosed`,
    `${header}\n${line},extra`,
    `${header}\n${line}"bad"tail`,
    header,
  ])('refuses malformed or undocumented CSV: %s', value => {
    expect(() => parseAppointmentCsv(value)).toThrow();
  });
  it('enforces exact byte and record limits', () => {
    expect(parseAppointmentCsv(`${header}\n${Array(100).fill(line).join('\n')}`)).toHaveLength(100);
    expect(() => parseAppointmentCsv(`${header}\n${Array(101).fill(line).join('\n')}`)).toThrow('100');
    expect(() => parseAppointmentCsv('x'.repeat(256 * 1024 + 1))).toThrow('256');
  });
});

describe('strict appointment fields and clinic timezone', () => {
  it('accepts verified-ID shape or explicitly unlinked data', () => {
    expect(validateImportRow(row(), 'America/Toronto')).toBeNull();
    expect(validateImportRow({ ...row(), patient_id: 'aabbccdd-1111-2222-3333-aabbccddeeff' }, 'America/Toronto')).toBeNull();
  });
  it.each([
    ['external_id', ''], ['external_id', 'unsafe id'], ['patient_id', 'Patient Name'],
    ['patient_name', ' '], ['duration_minutes', '0'], ['duration_minutes', '30.0'],
    ['appointment_type', 'unknown'], ['notes', 'x'.repeat(2001)], ['notes', '\0'], ['patient_name', 'Synthetic\nPatient'],
    ['scheduled_at', '11/04/2026 9:00'], ['scheduled_at', '2026-11-04T09:00:00'],
    ['scheduled_at', '2026-02-30T09:00:00-05:00'],
    ['scheduled_at', '2026-03-08T02:30:00-05:00'],
    ['scheduled_at', '2026-07-04T09:00:00-05:00'],
    ['scheduled_at', '2026-11-04T09:00:00+05:00'],
  ])('rejects invalid %s: %s', (field, value) => {
    expect(validateImportRow({ ...row(), [field]: value }, 'America/Toronto')).not.toBeNull();
  });
  it('accepts both fall-back instants only with their correct explicit offsets', () => {
    for (const offset of ['-04:00', '-05:00']) {
      expect(validateImportRow({ ...row(), scheduled_at: `2026-11-01T01:30:00${offset}` }, 'America/Toronto')).toBeNull();
    }
  });
  it('uses the configured clinic zone, not the browser zone', () => {
    expect(validateImportRow(row(), 'America/Vancouver')).not.toBeNull();
    // Test zone selection with a settled historical offset. Vancouver stopped
    // falling back in 2026; older and newer ICU databases disagree on that year.
    // https://news.gov.bc.ca/releases/2026AG0013-000209
    expect(validateImportRow({ ...row(), scheduled_at: '2025-11-04T09:00:00-08:00' }, 'America/Vancouver')).toBeNull();
    expect(validateImportRow({ ...row(), scheduled_at: '2026-11-04T09:00:00+00:00' }, 'UTC')).toBeNull();
  });
});
