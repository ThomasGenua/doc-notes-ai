import { toCalendarDate, parseCalendarDate } from './calendarDate';

/**
 * Reading a patient list out of a CSV file.
 *
 * The importer split lines on commas, so a name like "Okoye, Ada" or an
 * address with a comma in it shifted every later column by one and wrote the
 * pieces into the wrong fields; it passed the date of birth through exactly as
 * typed, so "04/11/1962" was sent to the database, which read it as it saw fit
 * or refused it; and a row the server refused was skipped without a word.
 *
 * `parseCsv` follows RFC 4180: quoted fields may contain commas, quotes
 * (doubled) and line breaks; CRLF, LF and CR all end a record; a byte-order mark
 * from Excel is dropped. `checkImportRow` holds a row to what a chart needs.
 */
export interface ParsedCsv {
  headers: string[];
  rows: Array<Record<string, string>>;
}

export function parseCsv(input: string): ParsedCsv {
  const text = input.replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let sawAnything = false;

  const endField = () => {
    record.push(field);
    field = '';
  };
  const endRecord = () => {
    endField();
    // A blank line is not a record.
    if (record.length > 1 || record[0]!.trim() !== '') records.push(record);
    record = [];
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    sawAnything = true;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"' && field === '') {
      quoted = true;
    } else if (c === ',') {
      endField();
    } else if (c === '\r') {
      if (text[i + 1] === '\n') i++;
      endRecord();
    } else if (c === '\n') {
      endRecord();
    } else {
      field += c;
    }
  }
  if (sawAnything && (field !== '' || record.length > 0)) endRecord();

  if (records.length === 0) return { headers: [], rows: [] };
  const headers = records[0]!.map((h) => h.trim());
  const rows = records.slice(1).map((values) => {
    const row: Record<string, string> = {};
    headers.forEach((header, index) => {
      row[header] = (values[index] ?? '').trim();
    });
    return row;
  });
  return { headers, rows };
}

export type ImportField = 'firstName' | 'lastName' | 'dateOfBirth' | 'gender' | 'phone' | 'email' | 'address';

export type ColumnMapping = Record<ImportField, string>;

export const IMPORT_FIELDS: readonly ImportField[] = ['firstName', 'lastName', 'dateOfBirth', 'gender', 'phone', 'email', 'address'];

export const EMPTY_MAPPING: ColumnMapping = {
  firstName: '',
  lastName: '',
  dateOfBirth: '',
  gender: '',
  phone: '',
  email: '',
  address: '',
};

export function detectMapping(headers: readonly string[]): ColumnMapping {
  const find = (pattern: RegExp, except?: RegExp) => headers.find((h) => pattern.test(h) && !(except && except.test(h))) ?? '';
  return {
    firstName: find(/first.?name/i),
    lastName: find(/last.?name/i),
    dateOfBirth: find(/dob|birth|date.?of.?birth/i),
    gender: find(/gender|sex/i),
    phone: find(/phone|tel|mobile/i),
    email: find(/e.?mail/i),
    // "Email Address" is the email column, not the street address.
    address: find(/address/i, /e.?mail/i),
  };
}

/** A reason a row cannot be imported; worded at render, in the current language. */
export type RowProblem =
  | 'firstNameMissing'
  | 'lastNameMissing'
  | 'dobFormat' // not YYYY-MM-DD, or not a real calendar day
  | 'dobFuture';

export interface ImportRecord {
  firstName: string;
  lastName: string;
  /** 'YYYY-MM-DD' or ''. */
  dateOfBirth: string;
  gender: string;
  phone: string;
  email: string;
  address: string;
}

export interface CheckedRow {
  /** 2 for the first data row: the line number in the file as a spreadsheet shows it. */
  line: number;
  record: ImportRecord;
  problems: RowProblem[];
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A date of birth must be written YYYY-MM-DD. Other layouts are not guessed at:
 * "04/11/1962" is April 11th to an American and the 4th of November to a
 * Canadian reading dd/MM, and a chart with the wrong birthday is a
 * patient-identification error nobody will notice until it matters.
 */
export function checkDateOfBirth(value: string, today: Date = new Date()): RowProblem | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (!ISO_DAY.test(trimmed)) return 'dobFormat';
  const day = parseCalendarDate(trimmed);
  if (!day) return 'dobFormat';
  if (trimmed > toCalendarDate(today)) return 'dobFuture';
  return null;
}

export function checkImportRows(
  rows: ReadonlyArray<Record<string, string>>,
  mapping: ColumnMapping,
  today: Date = new Date(),
): CheckedRow[] {
  const cell = (row: Record<string, string>, field: ImportField) => (mapping[field] ? (row[mapping[field]] ?? '').trim() : '');
  return rows.map((row, index) => {
    const record: ImportRecord = {
      firstName: cell(row, 'firstName'),
      lastName: cell(row, 'lastName'),
      dateOfBirth: cell(row, 'dateOfBirth'),
      gender: cell(row, 'gender'),
      phone: cell(row, 'phone'),
      email: cell(row, 'email'),
      address: cell(row, 'address'),
    };
    const problems: RowProblem[] = [];
    if (!record.firstName) problems.push('firstNameMissing');
    if (!record.lastName) problems.push('lastNameMissing');
    const dob = checkDateOfBirth(record.dateOfBirth, today);
    if (dob) problems.push(dob);
    return { line: index + 2, record, problems };
  });
}

export interface RefusedRow {
  line: number;
  name: string;
  reason: string;
}

export interface ImportSummary {
  imported: number;
  refused: RefusedRow[];
  total: number;
}

export type ImportOutcome = 'none' | 'some' | 'all';

/** What the clinician is told: nothing imported is an error, part is a warning, all is success. */
export function importOutcome(summary: ImportSummary): ImportOutcome {
  if (summary.imported === 0) return 'none';
  return summary.refused.length > 0 || summary.imported < summary.total ? 'some' : 'all';
}
