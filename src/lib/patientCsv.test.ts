import { describe, expect, it } from 'vitest';
import { checkDateOfBirth, checkImportRows, detectMapping, importOutcome, parseCsv } from './patientCsv';

describe('parseCsv', () => {
  it('reads a plain file', () => {
    expect(parseCsv('First Name,Last Name\nAda,Okoye\nBen,Larsson\n')).toEqual({
      headers: ['First Name', 'Last Name'],
      rows: [
        { 'First Name': 'Ada', 'Last Name': 'Okoye' },
        { 'First Name': 'Ben', 'Last Name': 'Larsson' },
      ],
    });
  });

  it('keeps a comma inside quotes in its own field, where a naive split shifted every later column', () => {
    const { rows } = parseCsv('Name,Address,Phone\n"Okoye, Ada","12 Main St, Unit 4, Toronto",416-555-0100\n');
    expect(rows[0]).toEqual({ Name: 'Okoye, Ada', Address: '12 Main St, Unit 4, Toronto', Phone: '416-555-0100' });
  });

  it('reads a doubled quote as one quote', () => {
    const { rows } = parseCsv('Name,Notes\nAda,"Says ""hello"" often"\n');
    expect(rows[0]!.Notes).toBe('Says "hello" often');
  });

  it('reads a line break inside quotes as part of the field', () => {
    const { rows } = parseCsv('Name,Address\nAda,"1 Main St\nToronto"\nBen,Elsewhere\n');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.Address).toBe('1 Main St\nToronto');
  });

  it('accepts CRLF, LF and lone CR line endings', () => {
    for (const eol of ['\r\n', '\n', '\r']) {
      const { rows } = parseCsv(['A,B', '1,2', '3,4'].join(eol) + eol);
      expect(rows, JSON.stringify(eol)).toEqual([{ A: '1', B: '2' }, { A: '3', B: '4' }]);
    }
  });

  it('drops the byte-order mark Excel writes, so the first header still matches', () => {
    const { headers } = parseCsv('﻿First Name,Last Name\nAda,Okoye');
    expect(headers[0]).toBe('First Name');
  });

  it('ignores blank lines and a missing final newline', () => {
    expect(parseCsv('A,B\n\n1,2\n\n').rows).toEqual([{ A: '1', B: '2' }]);
    expect(parseCsv('A,B\n1,2').rows).toEqual([{ A: '1', B: '2' }]);
  });

  it('fills a short row with empty values and ignores extras', () => {
    const { rows } = parseCsv('A,B,C\n1\n1,2,3,4\n');
    expect(rows).toEqual([{ A: '1', B: '', C: '' }, { A: '1', B: '2', C: '3' }]);
  });

  it('keeps an empty quoted field', () => {
    expect(parseCsv('A,B,C\n1,"",3\n').rows[0]).toEqual({ A: '1', B: '', C: '3' });
  });

  it('handles an empty file', () => {
    expect(parseCsv('')).toEqual({ headers: [], rows: [] });
    expect(parseCsv('﻿')).toEqual({ headers: [], rows: [] });
  });
});

describe('date of birth', () => {
  const today = new Date(2026, 8, 29); // 29 September 2026

  it('accepts YYYY-MM-DD, and none at all', () => {
    expect(checkDateOfBirth('1962-04-11', today)).toBeNull();
    expect(checkDateOfBirth('', today)).toBeNull();
    expect(checkDateOfBirth('2026-09-29', today)).toBeNull(); // born today
  });

  it('refuses any other layout instead of guessing which is the month', () => {
    for (const bad of ['04/11/1962', '11/04/1962', '1962/04/11', 'April 11, 1962', '11-04-1962', '1962-4-11', '62-04-11', '1962-04-11T00:00:00Z']) {
      expect(checkDateOfBirth(bad, today), bad).toBe('dobFormat');
    }
  });

  it('refuses a day that does not exist', () => {
    expect(checkDateOfBirth('2026-02-30', today)).toBe('dobFormat');
    expect(checkDateOfBirth('1962-13-01', today)).toBe('dobFormat');
    expect(checkDateOfBirth('2023-02-29', today)).toBe('dobFormat');
    expect(checkDateOfBirth('2024-02-29', today)).toBeNull();
  });

  it('refuses a date in the future', () => {
    expect(checkDateOfBirth('2026-09-30', today)).toBe('dobFuture');
    expect(checkDateOfBirth('2045-01-01', today)).toBe('dobFuture');
  });
});

describe('checking rows', () => {
  const mapping = detectMapping(['First Name', 'Last Name', 'DOB', 'Sex', 'Mobile', 'E-mail', 'Home Address']);

  it('detects the usual column names', () => {
    expect(mapping).toEqual({ firstName: 'First Name', lastName: 'Last Name', dateOfBirth: 'DOB', gender: 'Sex', phone: 'Mobile', email: 'E-mail', address: 'Home Address' });
  });

  it('returns every mapped field of a good row and no problems', () => {
    const [row] = checkImportRows(
      [{ 'First Name': ' Ada ', 'Last Name': 'Okoye', DOB: '1962-04-11', Sex: 'F', Mobile: '416-555-0100', 'E-mail': 'a@example.com', 'Home Address': '1 Main St' }],
      mapping,
      new Date(2026, 8, 29),
    );
    expect(row).toEqual({
      line: 2,
      record: { firstName: 'Ada', lastName: 'Okoye', dateOfBirth: '1962-04-11', gender: 'F', phone: '416-555-0100', email: 'a@example.com', address: '1 Main St' },
      problems: [],
    });
  });

  it('numbers rows as the spreadsheet does, and lists every problem in a row', () => {
    const rows = checkImportRows(
      [
        { 'First Name': 'Ada', 'Last Name': 'Okoye', DOB: '', Sex: '', Mobile: '', 'E-mail': '', 'Home Address': '' },
        { 'First Name': '', 'Last Name': '', DOB: '04/11/1962', Sex: '', Mobile: '', 'E-mail': '', 'Home Address': '' },
      ],
      mapping,
      new Date(2026, 8, 29),
    );
    expect(rows.map((r) => r.line)).toEqual([2, 3]);
    expect(rows[1]!.problems).toEqual(['firstNameMissing', 'lastNameMissing', 'dobFormat']);
  });

  it('leaves an unmapped field empty', () => {
    const [row] = checkImportRows([{ A: 'Ada', B: 'Okoye' }], { ...mapping, firstName: 'A', lastName: 'B', dateOfBirth: '', gender: '', phone: '', email: '', address: '' });
    expect(row!.record.dateOfBirth).toBe('');
    expect(row!.problems).toEqual([]);
  });
});

describe('reporting an import', () => {
  it('is an error when nothing was imported, however the rows failed', () => {
    expect(importOutcome({ imported: 0, refused: [{ line: 2, name: 'Ada Okoye', reason: 'x' }], total: 1 })).toBe('none');
    expect(importOutcome({ imported: 0, refused: [], total: 3 })).toBe('none');
  });

  it('is a warning when some rows went in and some did not', () => {
    expect(importOutcome({ imported: 2, refused: [{ line: 4, name: 'Ben Larsson', reason: 'x' }], total: 3 })).toBe('some');
  });

  it('is a success only when every row went in', () => {
    expect(importOutcome({ imported: 3, refused: [], total: 3 })).toBe('all');
  });
});
