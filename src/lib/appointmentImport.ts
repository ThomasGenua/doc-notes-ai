import { formatInTimeZone } from 'date-fns-tz';

export const IMPORT_COLUMNS = ['external_id', 'patient_id', 'patient_name', 'scheduled_at', 'duration_minutes', 'appointment_type', 'notes'] as const;
export const MAX_IMPORT_BYTES = 256 * 1024;
export const MAX_IMPORT_ROWS = 100;
export const IMPORT_TYPES = ['new-patient', 'follow-up', 'urgent', 'telehealth', 'annual-physical'];

export interface AppointmentImportRow {
  row_number: number;
  external_id: string;
  patient_id: string;
  patient_name: string;
  scheduled_at: string;
  duration_minutes: string;
  appointment_type: string;
  notes: string;
  reviewed_unlinked?: boolean;
}

export interface AppointmentImportResult {
  row_number: number;
  status: 'ready' | 'duplicate' | 'error' | 'imported';
  message: string;
  patient_name?: string;
  appointment_id?: string;
}

// Strict CSV, including escaped quotes and embedded newlines. Never evaluate
// spreadsheet formulas or guess delimiters, dates, patients, or column names.
function csvRecords(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [], field = '', quoted = false, closed = false;
  const endField = () => { record.push(field); field = ''; closed = false; };
  const endRecord = () => {
    endField();
    records.push(record);
    record = [];
    if (records.length > MAX_IMPORT_ROWS + 1) throw new Error('CSV is limited to 100 appointment rows.');
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else { quoted = false; closed = true; }
      } else field += c;
    } else if (c === ',') endField();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRecord();
    } else if (c === '"' && !field && !closed) quoted = true;
    else {
      if (c === '"' || closed) throw new Error(`Malformed CSV near record ${records.length + 1}.`);
      field += c;
    }
  }
  if (quoted) throw new Error('CSV has an unclosed quoted field.');
  if (field || record.length || closed) endRecord();
  return records;
}

export function parseAppointmentCsv(text: string): AppointmentImportRow[] {
  if (new TextEncoder().encode(text).length > MAX_IMPORT_BYTES) throw new Error('CSV must be 256 KiB or smaller.');
  const [header, ...records] = csvRecords(text.replace(/^\uFEFF/, ''));
  if (!header || header.join(',') !== IMPORT_COLUMNS.join(',')) {
    throw new Error(`CSV header must be exactly: ${IMPORT_COLUMNS.join(',')}`);
  }
  if (!records.length) throw new Error('CSV must contain at least one appointment.');
  return records.map((fields, i) => {
    if (fields.length !== IMPORT_COLUMNS.length) throw new Error(`Record ${i + 2}: expected 7 columns.`);
    return {
      row_number: i + 2, external_id: fields[0], patient_id: fields[1],
      patient_name: fields[2], scheduled_at: fields[3], duration_minutes: fields[4],
      appointment_type: fields[5], notes: fields[6],
    };
  });
}

export function validateImportRow(row: AppointmentImportRow, timeZone: string): string | null {
  if (!/^[A-Za-z0-9._:-]{1,100}$/.test(row.external_id)) return 'external_id must be 1-100 letters, digits, dots, underscores, colons or hyphens.';
  if (row.patient_id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.patient_id)) return 'patient_id must be an existing patient UUID or empty.';
  if (!row.patient_name.trim() || row.patient_name.length > 200) return 'patient_name is required (maximum 200 characters).';
  if (!IMPORT_TYPES.includes(row.appointment_type)) return 'Unknown appointment_type.';
  if (!['15', '30', '45', '60', '90'].includes(row.duration_minutes)) return 'duration_minutes must be 15, 30, 45, 60 or 90.';
  const control = (c: string) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127;
  if (row.notes.length > 2000 || [...row.patient_name].some(control)
    || [...row.notes].some(c => control(c) && !'\t\n\r'.includes(c))) return 'Invalid control characters or notes longer than 2000 characters.';
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00[+-]\d{2}:\d{2}$/.test(row.scheduled_at)) return 'scheduled_at must be YYYY-MM-DDTHH:mm:00+HH:mm (or -HH:mm), with an explicit clinic UTC offset.';
  const date = new Date(row.scheduled_at);
  if (!Number.isFinite(date.getTime()) || row.scheduled_at.slice(0, 4) < '1900') return 'Invalid scheduled_at.';
  try {
    if (formatInTimeZone(date, timeZone, "yyyy-MM-dd'T'HH:mm:ssxxx") !== row.scheduled_at) {
      return 'Date, wall-clock time or UTC offset does not match the clinic timezone (including daylight saving time).';
    }
  } catch {
    return 'Invalid date or clinic timezone.';
  }
  return null;
}
