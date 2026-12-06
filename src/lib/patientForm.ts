import type { Patient } from '@/types/medical';
import { toCalendarDate } from './calendarDate';
import { validateHealthCard } from './healthCard';
import { inEnglish, type Translate } from './uiMessages';

/**
 * The chart form, and what saving it writes.
 *
 * Two fields used to be written whether or not anyone touched them. The photo
 * was read from a property the Patient type did not have, so it was always
 * undefined and every save wrote `photo_url: null` — a photo survived exactly
 * until the next unrelated edit. The retention date was saved only by the
 * legal-hold button, so typing it and pressing Save kept nothing.
 *
 * Both are now written only when the form's value differs from the chart it
 * was opened from. An untouched field is left out of the update, so it cannot
 * be overwritten by a stale or missing copy of itself.
 */
export interface PatientFormState {
  firstName: string;
  lastName: string;
  /** 'YYYY-MM-DD' from the date input, or ''. */
  dateOfBirth: string;
  gender: string;
  phone: string;
  email: string;
  address: string;
  usState: string;
  usZip: string;
  allergies: string;
  medicalHistory: string;
  currentMedications: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  /** Storage key, or ''. */
  photoUrl: string;
  /** 'YYYY-MM-DD' from the date input, or ''. */
  retentionUntil: string;
  /** As typed; normalized on save. */
  healthCardNumber: string;
  /** Province code, or ''. */
  healthCardProvince: string;
}

export const EMPTY_PATIENT_FORM: PatientFormState = {
  firstName: '',
  lastName: '',
  dateOfBirth: '',
  gender: '',
  phone: '',
  email: '',
  address: '',
  usState: '',
  usZip: '',
  allergies: '',
  medicalHistory: '',
  currentMedications: '',
  emergencyContactName: '',
  emergencyContactPhone: '',
  photoUrl: '',
  retentionUntil: '',
  healthCardNumber: '',
  healthCardProvince: '',
};

export function formFromPatient(patient: Patient | null): PatientFormState {
  if (!patient) return { ...EMPTY_PATIENT_FORM };
  return {
    firstName: patient.firstName,
    lastName: patient.lastName,
    // Local parts: a date-only value has no time zone to be converted through.
    dateOfBirth: patient.dateOfBirth ? toCalendarDate(patient.dateOfBirth) : '',
    gender: patient.gender || '',
    phone: patient.phone || '',
    email: patient.email || '',
    address: patient.address || '',
    usState: patient.usState ?? '',
    usZip: patient.usZip ?? '',
    allergies: patient.allergies.join(', '),
    medicalHistory: patient.medicalHistory.join('\n'),
    currentMedications: patient.currentMedications.join('\n'),
    emergencyContactName: patient.emergencyContactName || '',
    emergencyContactPhone: patient.emergencyContactPhone || '',
    photoUrl: patient.photoUrl || '',
    retentionUntil: patient.retentionUntil ? toCalendarDate(patient.retentionUntil) : '',
    healthCardNumber: patient.healthCardNumber || '',
    healthCardProvince: patient.healthCardProvince || '',
  };
}

export type PatientWrite = {
  physician_id: string;
  first_name: string;
  last_name: string;
  date_of_birth: string | null;
  gender: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  us_state?: string | null;
  us_zip?: string | null;
  allergies: string[];
  medical_history: string[];
  current_medications: string[];
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  /** Present only when the photo was changed. */
  photo_url?: string | null;
  /** Present only when the date was changed. */
  retention_until?: string | null;
  /** Present only when the health card changed. */
  health_card_number?: string | null;
  health_card_province?: string | null;
};

export function buildPatientWrite(form: PatientFormState, original: Patient | null, physicianId: string): PatientWrite {
  const write: PatientWrite = {
    physician_id: physicianId,
    first_name: form.firstName.trim(),
    last_name: form.lastName.trim(),
    date_of_birth: form.dateOfBirth || null,
    gender: form.gender || null,
    phone: form.phone || null,
    email: form.email || null,
    address: form.address || null,
    allergies: form.allergies.split(',').map((a) => a.trim()).filter(Boolean),
    medical_history: form.medicalHistory.split('\n').map((h) => h.trim()).filter(Boolean),
    current_medications: form.currentMedications.split('\n').map((m) => m.trim()).filter(Boolean),
    emergency_contact_name: form.emergencyContactName || null,
    emergency_contact_phone: form.emergencyContactPhone || null,
  };

  const before = original ? formFromPatient(original) : EMPTY_PATIENT_FORM;
  if (form.usState !== before.usState) write.us_state = form.usState || null;
  if (form.usZip !== before.usZip) write.us_zip = form.usZip || null;
  if (form.photoUrl !== before.photoUrl) write.photo_url = form.photoUrl || null;
  if (form.retentionUntil !== before.retentionUntil) write.retention_until = form.retentionUntil || null;
  if (form.healthCardNumber !== before.healthCardNumber || form.healthCardProvince !== before.healthCardProvince) {
    const number = form.healthCardNumber.trim();
    write.health_card_number = number ? validateHealthCard(form.healthCardProvince, number).normalized : null;
    write.health_card_province = number ? form.healthCardProvince || null : null;
  }
  return write;
}

/**
 * Why the health card cannot be saved, or null. An empty card is fine (not
 * every patient has one at registration); a number needs its province and the
 * province's format.
 */
export function healthCardProblem(form: PatientFormState, ui: Translate = inEnglish): string | null {
  const number = form.healthCardNumber.trim();
  if (!number) return null;
  if (!form.healthCardProvince) return ui('Choose the province that issued the health card.');
  const result = validateHealthCard(form.healthCardProvince, number, ui);
  return result.valid ? null : result.message ?? ui('Check the health card number.');
}
