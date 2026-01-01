import { Prescription, Patient } from "@/types/medical";
import { format } from "date-fns";

interface PrescriptionPdfData {
  prescription: Prescription;
  patient?: Patient;
  physicianName: string;
  physicianEmail?: string;
}

export function generatePrescriptionPdf(data: PrescriptionPdfData): void {
  const { prescription, patient, physicianName, physicianEmail } = data;

  // Create a new window for printing
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert('Please allow popups to print prescriptions');
    return;
  }

  const html = `
<!DOCTYPE html>
<html>
<head>
  <title>Prescription - ${prescription.patientName}</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body {
      font-family: 'Georgia', serif;
      padding: 40px;
      max-width: 800px;
      margin: 0 auto;
      color: #1a1a1a;
    }
    .header {
      border-bottom: 3px double #2d9c91;
      padding-bottom: 20px;
      margin-bottom: 30px;
    }
    .header h1 {
      font-size: 28px;
      color: #2d9c91;
      margin-bottom: 5px;
    }
    .header p {
      font-size: 14px;
      color: #666;
    }
    .rx-symbol {
      font-size: 48px;
      color: #2d9c91;
      font-weight: bold;
      margin: 20px 0;
    }
    .patient-info {
      background: #f8f9fa;
      padding: 15px;
      border-radius: 8px;
      margin-bottom: 25px;
    }
    .patient-info h2 {
      font-size: 16px;
      margin-bottom: 10px;
      color: #333;
    }
    .patient-info p {
      font-size: 14px;
      margin: 5px 0;
    }
    .medication {
      border: 2px solid #2d9c91;
      border-radius: 8px;
      padding: 25px;
      margin-bottom: 25px;
    }
    .medication h3 {
      font-size: 24px;
      color: #1a1a1a;
      margin-bottom: 15px;
      border-bottom: 1px solid #e0e0e0;
      padding-bottom: 10px;
    }
    .medication-detail {
      display: flex;
      margin: 10px 0;
    }
    .medication-detail label {
      font-weight: bold;
      width: 120px;
      color: #555;
    }
    .medication-detail span {
      flex: 1;
    }
    .instructions {
      background: #fff8e1;
      padding: 15px;
      border-radius: 8px;
      margin-top: 15px;
      border-left: 4px solid #ffc107;
    }
    .instructions h4 {
      font-size: 14px;
      margin-bottom: 8px;
      color: #856404;
    }
    .warnings {
      background: #ffebee;
      padding: 15px;
      border-radius: 8px;
      margin-top: 15px;
      border-left: 4px solid #f44336;
    }
    .warnings h4 {
      font-size: 14px;
      margin-bottom: 8px;
      color: #c62828;
    }
    .warnings ul {
      margin-left: 20px;
      font-size: 13px;
    }
    .signature {
      margin-top: 50px;
      padding-top: 20px;
      border-top: 1px solid #e0e0e0;
    }
    .signature-line {
      margin-top: 50px;
      border-bottom: 1px solid #333;
      width: 250px;
    }
    .signature p {
      font-size: 12px;
      color: #666;
      margin-top: 5px;
    }
    .footer {
      margin-top: 40px;
      padding-top: 20px;
      border-top: 1px solid #e0e0e0;
      font-size: 11px;
      color: #999;
      text-align: center;
    }
    @media print {
      body {
        padding: 20px;
      }
      .no-print {
        display: none;
      }
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>Medical Prescription</h1>
    <p>${physicianName}${physicianEmail ? ` • ${physicianEmail}` : ''}</p>
    <p>Date: ${format(prescription.createdAt, 'MMMM d, yyyy')}</p>
  </div>

  <div class="rx-symbol">℞</div>

  <div class="patient-info">
    <h2>Patient Information</h2>
    <p><strong>Name:</strong> ${prescription.patientName}</p>
    ${patient ? `
      ${patient.dateOfBirth ? `<p><strong>DOB:</strong> ${format(patient.dateOfBirth, 'MMMM d, yyyy')}</p>` : ''}
      ${patient.phone ? `<p><strong>Phone:</strong> ${patient.phone}</p>` : ''}
      ${patient.allergies?.length ? `<p><strong>Allergies:</strong> ${patient.allergies.join(', ')}</p>` : ''}
    ` : ''}
  </div>

  <div class="medication">
    <h3>${prescription.medicationName}</h3>
    
    <div class="medication-detail">
      <label>Dosage:</label>
      <span>${prescription.dosage}</span>
    </div>
    
    <div class="medication-detail">
      <label>Frequency:</label>
      <span>${prescription.frequency}</span>
    </div>
    
    ${prescription.duration ? `
    <div class="medication-detail">
      <label>Duration:</label>
      <span>${prescription.duration}</span>
    </div>
    ` : ''}
    
    ${prescription.quantity ? `
    <div class="medication-detail">
      <label>Quantity:</label>
      <span>${prescription.quantity}</span>
    </div>
    ` : ''}
    
    <div class="medication-detail">
      <label>Refills:</label>
      <span>${prescription.refills}</span>
    </div>

    ${prescription.instructions ? `
    <div class="instructions">
      <h4>Instructions:</h4>
      <p>${prescription.instructions}</p>
    </div>
    ` : ''}

    ${prescription.warnings?.length ? `
    <div class="warnings">
      <h4>Warnings:</h4>
      <ul>
        ${prescription.warnings.map(w => `<li>${w}</li>`).join('')}
      </ul>
    </div>
    ` : ''}
  </div>

  <div class="signature">
    <div class="signature-line"></div>
    <p>Prescriber Signature</p>
    <p style="margin-top: 15px;">${physicianName}</p>
  </div>

  <div class="footer">
    <p>This prescription is valid for 30 days from the date of issue unless otherwise specified.</p>
    <p>Generated by MedAssist Clinical AI</p>
  </div>

  <div class="no-print" style="margin-top: 30px; text-align: center;">
    <button onclick="window.print()" style="
      background: #2d9c91;
      color: white;
      border: none;
      padding: 12px 24px;
      font-size: 16px;
      border-radius: 8px;
      cursor: pointer;
    ">Print Prescription</button>
    <button onclick="window.close()" style="
      background: #e0e0e0;
      color: #333;
      border: none;
      padding: 12px 24px;
      font-size: 16px;
      border-radius: 8px;
      cursor: pointer;
      margin-left: 10px;
    ">Close</button>
  </div>
</body>
</html>
  `;

  printWindow.document.write(html);
  printWindow.document.close();
}
