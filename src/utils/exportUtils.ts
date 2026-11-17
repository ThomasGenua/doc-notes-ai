import { Patient, Appointment, LabResult, Vitals, Prescription } from '@/types/medical';
import { format } from 'date-fns';

// Export vitals to CSV
export function exportVitalsToCSV(vitals: Vitals[]): void {
  const headers = ['Patient Name', 'Date', 'BP Systolic', 'BP Diastolic', 'Heart Rate', 'Temperature', 'Weight', 'Height', 'O2 Sat', 'Resp Rate', 'Notes'];
  
  const rows = vitals.map(v => [
    v.patientName,
    format(v.recordedAt, 'yyyy-MM-dd HH:mm'),
    v.bloodPressureSystolic?.toString() || '',
    v.bloodPressureDiastolic?.toString() || '',
    v.heartRate?.toString() || '',
    v.temperature?.toString() || '',
    v.weight?.toString() || '',
    v.height?.toString() || '',
    v.oxygenSaturation?.toString() || '',
    v.respiratoryRate?.toString() || '',
    v.notes || '',
  ]);

  const csvContent = [
    headers.join(','),
    ...rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
  ].join('\n');

  downloadFile(csvContent, 'vitals.csv', 'text/csv');
}

/**
 * Prescriptions as CSV. Every cell is quoted: a patient entered as
 * "Smith, John" or a frequency like "1 tab, twice daily" used to split into
 * extra columns and shift every value after it under the wrong heading.
 */
export function prescriptionsCsv(prescriptions: Array<Prescription & { statusLabel: string }>): string {
  const headers = ['Patient', 'Medication', 'Dosage', 'Frequency', 'Status', 'Refills Remaining', 'Created'];
  const rows = prescriptions.map(rx => [
    rx.patientName,
    rx.medicationName,
    rx.dosage,
    rx.frequency,
    rx.statusLabel,
    String(rx.refillsRemaining ?? 0),
    format(rx.createdAt, 'yyyy-MM-dd'),
  ]);
  return [headers, ...rows]
    .map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n');
}

export function exportPrescriptionsToCSV(prescriptions: Array<Prescription & { statusLabel: string }>): void {
  downloadFile(prescriptionsCsv(prescriptions), `prescriptions-${format(new Date(), 'yyyy-MM-dd')}.csv`, 'text/csv');
}

// Export patients to CSV
export function exportPatientsToCSV(patients: Patient[]): void {
  const headers = ['Last Name', 'First Name', 'Date of Birth', 'Gender', 'Phone', 'Email', 'Allergies', 'Medical History'];
  
  const rows = patients.map(p => [
    p.lastName,
    p.firstName,
    p.dateOfBirth ? format(p.dateOfBirth, 'yyyy-MM-dd') : '',
    p.gender || '',
    p.phone || '',
    p.email || '',
    p.allergies.join('; '),
    p.medicalHistory.join('; '),
  ]);

  const csvContent = [
    headers.join(','),
    ...rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
  ].join('\n');

  downloadFile(csvContent, 'patients.csv', 'text/csv');
}

// Export appointments to iCal format
export function exportAppointmentsToICS(appointments: Appointment[], physicianName: string = 'Physician'): void {
  const events = appointments.map(appt => {
    const startDate = formatICSDate(appt.scheduledAt);
    const endDate = formatICSDate(new Date(appt.scheduledAt.getTime() + appt.durationMinutes * 60000));
    const uid = `${appt.id}@medassist.app`;
    
    return [
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${formatICSDate(new Date())}`,
      `DTSTART:${startDate}`,
      `DTEND:${endDate}`,
      `SUMMARY:${escapeICSText(appt.patientName)} - ${appt.appointmentType.replace('-', ' ')}`,
      `DESCRIPTION:${escapeICSText(appt.notes || '')}`,
      `STATUS:${appt.status.toUpperCase()}`,
      `ORGANIZER:${physicianName}`,
      'END:VEVENT'
    ].join('\r\n');
  });

  const icsContent = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GPTDoc//Appointments//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...events,
    'END:VCALENDAR'
  ].join('\r\n');

  downloadFile(icsContent, 'appointments.ics', 'text/calendar');
}

// Export lab results to CSV
export function exportLabResultsToCSV(labs: LabResult[]): void {
  const headers = ['Patient Name', 'Test Name', 'Category', 'Value', 'Unit', 'Reference Range', 'Abnormal', 'Test Date', 'Notes'];
  
  const rows = labs.map(l => [
    l.patientName,
    l.testName,
    l.testCategory || '',
    l.value?.toString() || '',
    l.unit || '',
    l.referenceRange || '',
    l.isAbnormal ? 'Yes' : 'No',
    format(l.testDate, 'yyyy-MM-dd'),
    l.notes || '',
  ]);

  const csvContent = [
    headers.join(','),
    ...rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(','))
  ].join('\n');

  downloadFile(csvContent, 'lab_results.csv', 'text/csv');
}

// Helper to format date for iCal
function formatICSDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
}

// Helper to escape text for iCal
function escapeICSText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

// Helper to download file
function downloadFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export interface ParsedIcsAppointment {
  uid: string;
  summary: string;
  patientName: string;
  scheduledAt: Date;
  durationMinutes: number;
  notes: string;
}

/**
 * Parses VEVENT blocks from an .ics calendar file into appointment drafts.
 * No Google OAuth — file upload only for V1.
 */
export function parseAppointmentsFromICS(icsContent: string): ParsedIcsAppointment[] {
  const normalized = icsContent.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  const events = normalized.split('BEGIN:VEVENT').slice(1);
  const results: ParsedIcsAppointment[] = [];

  for (const block of events) {
    const body = block.split('END:VEVENT')[0] ?? '';
    const field = (name: string): string => {
      const match = body.match(new RegExp(`^${name}[^:]*:(.+)$`, 'mi'));
      return match?.[1]?.trim() ?? '';
    };
    const dtStartRaw = field('DTSTART');
    const dtEndRaw = field('DTEND');
    const summary = unescapeICSText(field('SUMMARY'));
    const description = unescapeICSText(field('DESCRIPTION'));
    const uid = field('UID') || `ics-${results.length}-${Date.now()}`;
    if (!dtStartRaw) continue;

    const scheduledAt = parseICSDate(dtStartRaw);
    if (Number.isNaN(scheduledAt.getTime())) continue;
    let durationMinutes = 30;
    if (dtEndRaw) {
      const end = parseICSDate(dtEndRaw);
      if (!Number.isNaN(end.getTime())) {
        durationMinutes = Math.max(5, Math.round((end.getTime() - scheduledAt.getTime()) / 60000));
      }
    }
    const patientName = summary.includes(' - ')
      ? summary.split(' - ')[0].trim()
      : (summary.trim() || 'Imported patient');

    results.push({
      uid,
      summary,
      patientName,
      scheduledAt,
      durationMinutes,
      notes: description,
    });
  }
  return results;
}

function parseICSDate(value: string): Date {
  // YYYYMMDDTHHMMSSZ or YYYYMMDDTHHMMSS or YYYYMMDD
  const v = value.trim();
  if (/^\d{8}T\d{6}Z$/i.test(v)) {
    return new Date(
      `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}T${v.slice(9, 11)}:${v.slice(11, 13)}:${v.slice(13, 15)}Z`,
    );
  }
  if (/^\d{8}T\d{6}$/i.test(v)) {
    return new Date(
      `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}T${v.slice(9, 11)}:${v.slice(11, 13)}:${v.slice(13, 15)}`,
    );
  }
  if (/^\d{8}$/.test(v)) {
    return new Date(`${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}T09:00:00`);
  }
  const parsed = new Date(v);
  return parsed;
}

function unescapeICSText(text: string): string {
  return text
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}
