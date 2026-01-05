import { forwardRef } from 'react';
import { format } from 'date-fns';

interface Patient {
  id: string;
  first_name: string;
  last_name: string;
  date_of_birth: string;
  gender: string;
  phone?: string;
  email?: string;
  address?: string;
  insurance_provider?: string;
  insurance_id?: string;
}

interface Problem {
  id: string;
  name: string;
  icd10_code?: string;
  status: string;
  onset_date?: string;
}

interface Medication {
  id: string;
  medication_name: string;
  dosage: string;
  frequency: string;
  status: string;
}

interface Allergy {
  id: string;
  allergen: string;
  reaction?: string;
  severity: string;
}

interface Vital {
  recorded_at: string;
  blood_pressure_systolic?: number;
  blood_pressure_diastolic?: number;
  heart_rate?: number;
  temperature?: number;
  weight?: number;
  height?: number;
}

interface PrintablePatientSummaryProps {
  patient: Patient;
  problems?: Problem[];
  medications?: Medication[];
  allergies?: Allergy[];
  vitals?: Vital;
  practiceName?: string;
  providerName?: string;
}

export const PrintablePatientSummary = forwardRef<HTMLDivElement, PrintablePatientSummaryProps>(
  ({ patient, problems = [], medications = [], allergies = [], vitals, practiceName, providerName }, ref) => {
    const calculateAge = (dob: string) => {
      const birthDate = new Date(dob);
      const today = new Date();
      let age = today.getFullYear() - birthDate.getFullYear();
      const monthDiff = today.getMonth() - birthDate.getMonth();
      if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
        age--;
      }
      return age;
    };

    return (
      <div ref={ref} className="p-8 bg-white text-black print:p-4" style={{ fontFamily: 'Arial, sans-serif' }}>
        {/* Header */}
        <div className="border-b-2 border-black pb-4 mb-4">
          <div className="flex justify-between items-start">
            <div>
              <h1 className="text-2xl font-bold">{practiceName || 'Medical Practice'}</h1>
              {providerName && <p className="text-sm">Provider: {providerName}</p>}
            </div>
            <div className="text-right text-sm">
              <p>Date: {format(new Date(), 'MMMM d, yyyy')}</p>
              <p>Time: {format(new Date(), 'h:mm a')}</p>
            </div>
          </div>
        </div>

        {/* Patient Demographics */}
        <div className="mb-6">
          <h2 className="text-lg font-bold border-b border-gray-400 mb-2">Patient Information</h2>
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p><strong>Name:</strong> {patient.first_name} {patient.last_name}</p>
              <p><strong>DOB:</strong> {format(new Date(patient.date_of_birth), 'MM/dd/yyyy')} (Age: {calculateAge(patient.date_of_birth)})</p>
              <p><strong>Gender:</strong> {patient.gender}</p>
              <p><strong>Phone:</strong> {patient.phone || 'Not on file'}</p>
            </div>
            <div>
              <p><strong>Email:</strong> {patient.email || 'Not on file'}</p>
              <p><strong>Address:</strong> {patient.address || 'Not on file'}</p>
              <p><strong>Insurance:</strong> {patient.insurance_provider || 'Not on file'}</p>
              <p><strong>Member ID:</strong> {patient.insurance_id || 'Not on file'}</p>
            </div>
          </div>
        </div>

        {/* Allergies */}
        <div className="mb-6">
          <h2 className="text-lg font-bold border-b border-gray-400 mb-2">Allergies</h2>
          {allergies.length > 0 ? (
            <ul className="text-sm list-disc pl-5">
              {allergies.map((allergy) => (
                <li key={allergy.id}>
                  <strong>{allergy.allergen}</strong>
                  {allergy.reaction && ` - ${allergy.reaction}`}
                  {allergy.severity && ` (${allergy.severity})`}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm italic">No known allergies (NKDA)</p>
          )}
        </div>

        {/* Active Problems */}
        <div className="mb-6">
          <h2 className="text-lg font-bold border-b border-gray-400 mb-2">Active Problems</h2>
          {problems.filter(p => p.status === 'active').length > 0 ? (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left py-1">Problem</th>
                  <th className="text-left py-1">ICD-10</th>
                  <th className="text-left py-1">Onset</th>
                </tr>
              </thead>
              <tbody>
                {problems.filter(p => p.status === 'active').map((problem) => (
                  <tr key={problem.id} className="border-b border-gray-200">
                    <td className="py-1">{problem.name}</td>
                    <td className="py-1">{problem.icd10_code || '-'}</td>
                    <td className="py-1">
                      {problem.onset_date ? format(new Date(problem.onset_date), 'MM/dd/yyyy') : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm italic">No active problems</p>
          )}
        </div>

        {/* Current Medications */}
        <div className="mb-6">
          <h2 className="text-lg font-bold border-b border-gray-400 mb-2">Current Medications</h2>
          {medications.filter(m => m.status === 'active').length > 0 ? (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left py-1">Medication</th>
                  <th className="text-left py-1">Dosage</th>
                  <th className="text-left py-1">Frequency</th>
                </tr>
              </thead>
              <tbody>
                {medications.filter(m => m.status === 'active').map((med) => (
                  <tr key={med.id} className="border-b border-gray-200">
                    <td className="py-1">{med.medication_name}</td>
                    <td className="py-1">{med.dosage}</td>
                    <td className="py-1">{med.frequency}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm italic">No active medications</p>
          )}
        </div>

        {/* Latest Vitals */}
        {vitals && (
          <div className="mb-6">
            <h2 className="text-lg font-bold border-b border-gray-400 mb-2">Latest Vitals</h2>
            <div className="grid grid-cols-3 gap-4 text-sm">
              {vitals.blood_pressure_systolic && vitals.blood_pressure_diastolic && (
                <p><strong>BP:</strong> {vitals.blood_pressure_systolic}/{vitals.blood_pressure_diastolic} mmHg</p>
              )}
              {vitals.heart_rate && (
                <p><strong>HR:</strong> {vitals.heart_rate} bpm</p>
              )}
              {vitals.temperature && (
                <p><strong>Temp:</strong> {vitals.temperature}°F</p>
              )}
              {vitals.weight && (
                <p><strong>Weight:</strong> {vitals.weight} lbs</p>
              )}
              {vitals.height && (
                <p><strong>Height:</strong> {vitals.height} in</p>
              )}
              <p><strong>Recorded:</strong> {format(new Date(vitals.recorded_at), 'MM/dd/yyyy h:mm a')}</p>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="mt-8 pt-4 border-t border-gray-400 text-xs text-gray-600">
          <p>This document is for informational purposes only and is not a substitute for professional medical advice.</p>
          <p>Generated on {format(new Date(), 'MMMM d, yyyy')} at {format(new Date(), 'h:mm a')}</p>
          <p className="mt-2">CONFIDENTIAL - Protected Health Information (PHI)</p>
        </div>
      </div>
    );
  }
);

PrintablePatientSummary.displayName = 'PrintablePatientSummary';
