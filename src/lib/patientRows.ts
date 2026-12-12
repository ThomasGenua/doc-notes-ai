import type { Patient } from '@/types/medical';
import { parseCalendarDate } from './calendarDate';
import { fetchAllRows } from './fetchAllRows';

/** The columns a chart is built from. */
export interface PatientRowShape {
  id: string;
  first_name: string;
  last_name: string;
  date_of_birth: string | null;
  gender: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  allergies: string[] | null;
  medical_history: string[] | null;
  current_medications: string[] | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archive_reason: string | null;
  legal_hold: boolean | null;
  retention_until: string | null;
  photo_url: string | null;
  us_state?: string | null;
  us_zip?: string | null;
  health_card_number?: string | null;
  health_card_province?: string | null;
}

/**
 * One chart from one row. The list, the dashboard's patient store, the merge
 * scan and the favourites all build a Patient, and each used to do it by hand:
 * a date of birth through `new Date(...)`, which reads a calendar day as UTC
 * midnight and shows it a day early in Canada, and no photo at all, so the
 * chart form opened without it and the next save wrote photo_url back as null.
 */
export function patientFromRow(p: PatientRowShape): Patient {
  return {
    id: p.id,
    firstName: p.first_name,
    lastName: p.last_name,
    dateOfBirth: parseCalendarDate(p.date_of_birth) ?? undefined,
    gender: p.gender || undefined,
    phone: p.phone || undefined,
    email: p.email || undefined,
    address: p.address || undefined,
    allergies: p.allergies || [],
    medicalHistory: p.medical_history || [],
    currentMedications: p.current_medications || [],
    emergencyContactName: p.emergency_contact_name || undefined,
    emergencyContactPhone: p.emergency_contact_phone || undefined,
    createdAt: new Date(p.created_at),
    updatedAt: new Date(p.updated_at),
    archivedAt: p.archived_at ? new Date(p.archived_at) : undefined,
    archiveReason: p.archive_reason || undefined,
    legalHold: Boolean(p.legal_hold),
    retentionUntil: parseCalendarDate(p.retention_until) ?? undefined,
    photoUrl: p.photo_url || undefined,
    usState: p.us_state || undefined,
    usZip: p.us_zip || undefined,
    healthCardNumber: p.health_card_number || undefined,
    healthCardProvince: p.health_card_province || undefined,
  };
}

export interface PatientsClient {
  from(table: 'patients'): {
    select(columns: string): {
      eq(column: string, value: string): {
        is(column: string, value: null): PatientsQuery;
      } & PatientsQuery;
    };
  };
}

interface PatientsQuery {
  order(column: string, options?: { ascending?: boolean }): PatientsQuery;
  range(from: number, to: number): PromiseLike<{ data: PatientRowShape[] | null; error: { message: string } | null }>;
}

/**
 * Every chart the physician has, all pages of it. `includeArchived: false` is
 * the active list. An error comes back as an error, never as an empty list.
 */
export async function fetchPatients(
  client: PatientsClient,
  physicianId: string,
  options: { includeArchived?: boolean } = {},
): Promise<{ data: Patient[] | null; error: { message: string } | null }> {
  const { data, error } = await fetchAllRows<PatientRowShape>((from, to) => {
    const base = client.from('patients').select('*').eq('physician_id', physicianId);
    const scoped = options.includeArchived ? base : base.is('archived_at', null);
    // `id` last: the tie-break that keeps pages from repeating or dropping rows.
    return scoped.order('last_name', { ascending: true }).order('id', { ascending: true }).range(from, to);
  });
  if (error || !data) return { data: null, error: error ?? { message: 'Patients could not be loaded' } };
  return { data: data.map(patientFromRow), error: null };
}
