import { forwardRef } from 'react';
import { format } from 'date-fns';

interface AVSData {
  patientName: string;
  dateOfBirth: string;
  visitDate: string;
  visitType: string;
  providerName: string;
  practiceName: string;
  practicePhone?: string;
  practiceAddress?: string;
  
  // Visit Summary
  chiefComplaint?: string;
  diagnoses?: Array<{ name: string; icd10?: string }>;
  
  // Instructions
  medicationChanges?: Array<{
    medication: string;
    instruction: string;
    isNew?: boolean;
  }>;
  
  patientInstructions?: string;
  dietaryInstructions?: string;
  activityRestrictions?: string;
  
  // Follow-up
  followUpInstructions?: string;
  nextAppointment?: {
    date: string;
    time: string;
    type: string;
  };
  
  referrals?: Array<{
    specialty: string;
    reason: string;
  }>;
  
  labOrders?: Array<{
    test: string;
    instructions?: string;
  }>;
  
  imagingOrders?: Array<{
    study: string;
    instructions?: string;
  }>;
  
  // Warning Signs
  returnPrecautions?: string[];
  emergencyInstructions?: string;
}

interface PrintableAVSProps {
  data: AVSData;
}

export const PrintableAVS = forwardRef<HTMLDivElement, PrintableAVSProps>(
  ({ data }, ref) => {
    return (
      <div ref={ref} className="p-8 bg-white text-black print:p-4" style={{ fontFamily: 'Arial, sans-serif' }}>
        {/* Header */}
        <div className="border-b-2 border-black pb-4 mb-4">
          <div className="flex justify-between items-start">
            <div>
              <h1 className="text-2xl font-bold">{data.practiceName}</h1>
              {data.practiceAddress && <p className="text-sm">{data.practiceAddress}</p>}
              {data.practicePhone && <p className="text-sm">Phone: {data.practicePhone}</p>}
            </div>
            <div className="text-right">
              <h2 className="text-xl font-bold">After-Visit Summary</h2>
              <p className="text-sm">Visit Date: {format(new Date(data.visitDate), 'MMMM d, yyyy')}</p>
            </div>
          </div>
        </div>

        {/* Patient Info */}
        <div className="bg-gray-100 p-4 mb-4 rounded">
          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p><strong>Patient:</strong> {data.patientName}</p>
              <p><strong>Date of Birth:</strong> {format(new Date(data.dateOfBirth), 'MM/dd/yyyy')}</p>
            </div>
            <div>
              <p><strong>Provider:</strong> {data.providerName}</p>
              <p><strong>Visit Type:</strong> {data.visitType}</p>
            </div>
          </div>
        </div>

        {/* Visit Summary */}
        <div className="mb-6">
          <h2 className="text-lg font-bold bg-gray-200 px-2 py-1 mb-2">Visit Summary</h2>
          {data.chiefComplaint && (
            <p className="text-sm mb-2"><strong>Reason for Visit:</strong> {data.chiefComplaint}</p>
          )}
          {data.diagnoses && data.diagnoses.length > 0 && (
            <div>
              <p className="text-sm font-semibold">Diagnoses:</p>
              <ul className="list-disc pl-5 text-sm">
                {data.diagnoses.map((dx, i) => (
                  <li key={i}>
                    {dx.name} {dx.icd10 && <span className="text-gray-500">({dx.icd10})</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Medication Changes */}
        {data.medicationChanges && data.medicationChanges.length > 0 && (
          <div className="mb-6">
            <h2 className="text-lg font-bold bg-gray-200 px-2 py-1 mb-2">Medication Instructions</h2>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left py-1">Medication</th>
                  <th className="text-left py-1">Instructions</th>
                </tr>
              </thead>
              <tbody>
                {data.medicationChanges.map((med, i) => (
                  <tr key={i} className="border-b border-gray-200">
                    <td className="py-1">
                      {med.medication}
                      {med.isNew && <span className="ml-2 text-xs bg-yellow-200 px-1 rounded">NEW</span>}
                    </td>
                    <td className="py-1">{med.instruction}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Patient Instructions */}
        {(data.patientInstructions || data.dietaryInstructions || data.activityRestrictions) && (
          <div className="mb-6">
            <h2 className="text-lg font-bold bg-gray-200 px-2 py-1 mb-2">Care Instructions</h2>
            <div className="text-sm space-y-2">
              {data.patientInstructions && (
                <div>
                  <p className="font-semibold">General Instructions:</p>
                  <p className="whitespace-pre-wrap">{data.patientInstructions}</p>
                </div>
              )}
              {data.dietaryInstructions && (
                <div>
                  <p className="font-semibold">Diet:</p>
                  <p>{data.dietaryInstructions}</p>
                </div>
              )}
              {data.activityRestrictions && (
                <div>
                  <p className="font-semibold">Activity:</p>
                  <p>{data.activityRestrictions}</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Follow-Up */}
        <div className="mb-6">
          <h2 className="text-lg font-bold bg-gray-200 px-2 py-1 mb-2">Follow-Up Care</h2>
          <div className="text-sm space-y-2">
            {data.followUpInstructions && (
              <p>{data.followUpInstructions}</p>
            )}
            {data.nextAppointment && (
              <div className="bg-blue-50 p-2 rounded border border-blue-200">
                <p className="font-semibold">Next Appointment:</p>
                <p>
                  {format(new Date(data.nextAppointment.date), 'EEEE, MMMM d, yyyy')} at {data.nextAppointment.time}
                </p>
                <p className="text-gray-600">{data.nextAppointment.type}</p>
              </div>
            )}
          </div>
        </div>

        {/* Referrals */}
        {data.referrals && data.referrals.length > 0 && (
          <div className="mb-6">
            <h2 className="text-lg font-bold bg-gray-200 px-2 py-1 mb-2">Referrals</h2>
            <ul className="list-disc pl-5 text-sm">
              {data.referrals.map((ref, i) => (
                <li key={i}>
                  <strong>{ref.specialty}:</strong> {ref.reason}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Pending Orders */}
        {((data.labOrders && data.labOrders.length > 0) || (data.imagingOrders && data.imagingOrders.length > 0)) && (
          <div className="mb-6">
            <h2 className="text-lg font-bold bg-gray-200 px-2 py-1 mb-2">Pending Tests</h2>
            <div className="text-sm space-y-2">
              {data.labOrders && data.labOrders.length > 0 && (
                <div>
                  <p className="font-semibold">Lab Tests:</p>
                  <ul className="list-disc pl-5">
                    {data.labOrders.map((lab, i) => (
                      <li key={i}>
                        {lab.test}
                        {lab.instructions && <span className="text-gray-600"> - {lab.instructions}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {data.imagingOrders && data.imagingOrders.length > 0 && (
                <div>
                  <p className="font-semibold">Imaging Studies:</p>
                  <ul className="list-disc pl-5">
                    {data.imagingOrders.map((img, i) => (
                      <li key={i}>
                        {img.study}
                        {img.instructions && <span className="text-gray-600"> - {img.instructions}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Warning Signs */}
        {(data.returnPrecautions || data.emergencyInstructions) && (
          <div className="mb-6 border-2 border-red-500 p-3 rounded">
            <h2 className="text-lg font-bold text-red-600 mb-2">⚠️ When to Seek Care</h2>
            {data.returnPrecautions && data.returnPrecautions.length > 0 && (
              <div className="text-sm">
                <p className="font-semibold">Call our office or seek medical attention if you experience:</p>
                <ul className="list-disc pl-5">
                  {data.returnPrecautions.map((precaution, i) => (
                    <li key={i}>{precaution}</li>
                  ))}
                </ul>
              </div>
            )}
            {data.emergencyInstructions && (
              <p className="text-sm mt-2 font-semibold text-red-600">
                {data.emergencyInstructions}
              </p>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="mt-8 pt-4 border-t border-gray-400 text-xs text-gray-600">
          <p><strong>Questions?</strong> Call us at {data.practicePhone || 'our office'}</p>
          <p className="mt-2">This After-Visit Summary was generated on {format(new Date(), 'MMMM d, yyyy')} at {format(new Date(), 'h:mm a')}</p>
          <p className="mt-2">CONFIDENTIAL - Protected Health Information (PHI)</p>
        </div>
      </div>
    );
  }
);

PrintableAVS.displayName = 'PrintableAVS';
