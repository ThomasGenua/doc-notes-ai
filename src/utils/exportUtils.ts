import { Patient, Appointment, LabResult, Vitals } from '@/types/medical';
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
    'PRODID:-//MedAssist//Appointments//EN',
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
