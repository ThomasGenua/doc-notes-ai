import { format } from "date-fns";
import { escapeHtml } from "@/lib/htmlEscape";

interface DiagnosisCode {
  code: string;
  description: string;
}

interface ProcedureCode {
  code: string;
  description: string;
  fee: number;
}

interface PatientInsurance {
  payerName: string;
  memberId: string;
  groupNumber?: string;
  subscriberName?: string;
  subscriberDob?: Date;
  relationshipToPatient?: string;
  planType?: string;
}

interface PatientData {
  firstName: string;
  lastName: string;
  dateOfBirth?: Date;
  gender?: string;
  address?: string;
  phone?: string;
}

interface ProviderData {
  name: string;
  npi?: string;
  taxId?: string;
  address?: string;
  phone?: string;
  practiceName?: string;
}

export interface CMS1500Data {
  superbillId: string;
  patientName: string;
  patient?: PatientData;
  insurance?: PatientInsurance;
  provider?: ProviderData;
  serviceDate: Date;
  diagnosisCodes: DiagnosisCode[];
  procedureCodes: ProcedureCode[];
  totalCharges: number;
  notes?: string;
}

export function generateCMS1500Pdf(data: CMS1500Data): void {
  const {
    patientName,
    patient,
    insurance,
    provider,
    serviceDate,
    diagnosisCodes,
    procedureCodes,
    totalCharges,
  } = data;

  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    alert('Please allow popups to generate CMS-1500 forms');
    return;
  }

  // Map diagnosis codes to letters (A, B, C, D, etc.) for linking to procedures
  const diagnosisPointers = diagnosisCodes.map((_, idx) => String.fromCharCode(65 + idx));

  const html = `
<!DOCTYPE html>
<html>
<head>
  <title>CMS-1500 Claim Form - ${escapeHtml(patientName)}</title>
  <style>
    * {
      margin: 0;
      padding: 0;
      box-sizing: border-box;
    }
    body {
      font-family: 'Courier New', monospace;
      font-size: 10px;
      padding: 15px;
      max-width: 8.5in;
      margin: 0 auto;
      background: #fff;
    }
    .cms-form {
      border: 2px solid #000;
      padding: 0;
    }
    .form-header {
      background: #000;
      color: #fff;
      text-align: center;
      padding: 8px;
      font-weight: bold;
      font-size: 14px;
      letter-spacing: 2px;
    }
    .form-row {
      display: flex;
      border-bottom: 1px solid #000;
    }
    .form-row:last-child {
      border-bottom: none;
    }
    .form-cell {
      border-right: 1px solid #000;
      padding: 4px 6px;
      min-height: 24px;
      display: flex;
      flex-direction: column;
    }
    .form-cell:last-child {
      border-right: none;
    }
    .cell-label {
      font-size: 7px;
      color: #666;
      text-transform: uppercase;
      margin-bottom: 2px;
    }
    .cell-value {
      font-size: 10px;
      font-weight: bold;
    }
    .section-header {
      background: #f0f0f0;
      font-weight: bold;
      padding: 6px;
      font-size: 9px;
      border-bottom: 1px solid #000;
      text-transform: uppercase;
    }
    .w-10 { flex: 0 0 10%; }
    .w-15 { flex: 0 0 15%; }
    .w-20 { flex: 0 0 20%; }
    .w-25 { flex: 0 0 25%; }
    .w-30 { flex: 0 0 30%; }
    .w-33 { flex: 0 0 33.33%; }
    .w-40 { flex: 0 0 40%; }
    .w-50 { flex: 0 0 50%; }
    .w-60 { flex: 0 0 60%; }
    .w-70 { flex: 0 0 70%; }
    .w-100 { flex: 0 0 100%; }
    .checkbox {
      display: inline-block;
      width: 12px;
      height: 12px;
      border: 1px solid #000;
      margin-right: 4px;
      text-align: center;
      line-height: 10px;
      font-size: 10px;
    }
    .checkbox.checked::after {
      content: "X";
    }
    .service-line {
      display: flex;
      border-bottom: 1px solid #ccc;
      font-size: 9px;
    }
    .service-line:last-child {
      border-bottom: none;
    }
    .service-cell {
      border-right: 1px solid #ccc;
      padding: 4px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .service-cell:last-child {
      border-right: none;
    }
    .service-header {
      background: #e0e0e0;
      font-weight: bold;
    }
    .totals-row {
      display: flex;
      justify-content: flex-end;
      padding: 8px;
      border-top: 2px solid #000;
      font-weight: bold;
    }
    .diagnosis-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      padding: 8px;
    }
    .diagnosis-item {
      border: 1px solid #ccc;
      padding: 4px;
      font-size: 9px;
    }
    .diagnosis-letter {
      font-weight: bold;
      color: #333;
    }
    .footer-note {
      padding: 8px;
      font-size: 8px;
      color: #666;
      text-align: center;
      border-top: 1px solid #ccc;
    }
    .signature-section {
      display: flex;
      padding: 10px;
      gap: 20px;
    }
    .signature-box {
      flex: 1;
      border: 1px solid #000;
      padding: 8px;
    }
    .signature-label {
      font-size: 7px;
      color: #666;
      text-transform: uppercase;
    }
    .signature-line {
      border-bottom: 1px solid #000;
      height: 30px;
      margin-top: 5px;
    }
    .no-print {
      margin-top: 20px;
      text-align: center;
    }
    @media print {
      body { padding: 0; }
      .no-print { display: none; }
    }
  </style>
</head>
<body>
  <div class="cms-form">
    <div class="form-header">HEALTH INSURANCE CLAIM FORM (CMS-1500)</div>
    
    <!-- Section 1: Insurance Information -->
    <div class="section-header">1. Insurance Information</div>
    <div class="form-row">
      <div class="form-cell w-25">
        <div class="cell-label">1. Insurance Type</div>
        <div class="cell-value">
          <span class="checkbox ${insurance?.planType === 'Medicare' ? 'checked' : ''}"></span>Medicare
          <span class="checkbox ${insurance?.planType === 'Medicaid' ? 'checked' : ''}"></span>Medicaid
          <span class="checkbox ${insurance?.planType === 'HMO' || insurance?.planType === 'PPO' ? 'checked' : ''}"></span>Group
        </div>
      </div>
      <div class="form-cell w-25">
        <div class="cell-label">1a. Insured's I.D. Number</div>
        <div class="cell-value">${escapeHtml(insurance?.memberId || '')}</div>
      </div>
      <div class="form-cell w-25">
        <div class="cell-label">11. Insured's Policy Group</div>
        <div class="cell-value">${escapeHtml(insurance?.groupNumber || '')}</div>
      </div>
      <div class="form-cell w-25">
        <div class="cell-label">Insurance Plan Name</div>
        <div class="cell-value">${escapeHtml(insurance?.payerName || '')}</div>
      </div>
    </div>

    <!-- Section 2: Patient Information -->
    <div class="section-header">2. Patient Information</div>
    <div class="form-row">
      <div class="form-cell w-40">
        <div class="cell-label">2. Patient's Name (Last, First, Middle)</div>
        <div class="cell-value">${patient ? `${escapeHtml(patient.lastName)}, ${escapeHtml(patient.firstName)}` : escapeHtml(patientName)}</div>
      </div>
      <div class="form-cell w-20">
        <div class="cell-label">3. Patient's Birth Date</div>
        <div class="cell-value">${patient?.dateOfBirth ? format(patient.dateOfBirth, 'MM/dd/yyyy') : ''}</div>
      </div>
      <div class="form-cell w-10">
        <div class="cell-label">Sex</div>
        <div class="cell-value">
          <span class="checkbox ${patient?.gender?.toLowerCase() === 'male' ? 'checked' : ''}"></span>M
          <span class="checkbox ${patient?.gender?.toLowerCase() === 'female' ? 'checked' : ''}"></span>F
        </div>
      </div>
      <div class="form-cell w-30">
        <div class="cell-label">5. Patient's Address</div>
        <div class="cell-value">${escapeHtml(patient?.address || '')}</div>
      </div>
    </div>
    <div class="form-row">
      <div class="form-cell w-40">
        <div class="cell-label">4. Insured's Name (Last, First, Middle)</div>
        <div class="cell-value">${escapeHtml(insurance?.subscriberName || (patient ? `${patient.lastName}, ${patient.firstName}` : patientName))}</div>
      </div>
      <div class="form-cell w-20">
        <div class="cell-label">Insured's Birth Date</div>
        <div class="cell-value">${insurance?.subscriberDob ? format(insurance.subscriberDob, 'MM/dd/yyyy') : ''}</div>
      </div>
      <div class="form-cell w-20">
        <div class="cell-label">6. Patient Relationship</div>
        <div class="cell-value">
          <span class="checkbox ${!insurance?.relationshipToPatient || insurance?.relationshipToPatient === 'self' ? 'checked' : ''}"></span>Self
          <span class="checkbox ${insurance?.relationshipToPatient === 'spouse' ? 'checked' : ''}"></span>Spouse
          <span class="checkbox ${insurance?.relationshipToPatient === 'child' ? 'checked' : ''}"></span>Child
        </div>
      </div>
      <div class="form-cell w-20">
        <div class="cell-label">Telephone</div>
        <div class="cell-value">${escapeHtml(patient?.phone || '')}</div>
      </div>
    </div>

    <!-- Section 21: Diagnosis Codes -->
    <div class="section-header">21. Diagnosis or Nature of Illness or Injury (ICD-10-CM)</div>
    <div class="diagnosis-grid">
      ${diagnosisCodes.slice(0, 12).map((dx, idx) => `
        <div class="diagnosis-item">
          <span class="diagnosis-letter">${String.fromCharCode(65 + idx)}.</span>
          ${escapeHtml(dx.code)} - ${escapeHtml(dx.description.substring(0, 30))}${dx.description.length > 30 ? '...' : ''}
        </div>
      `).join('')}
      ${Array(Math.max(0, 4 - diagnosisCodes.length)).fill(0).map((_, idx) => `
        <div class="diagnosis-item">
          <span class="diagnosis-letter">${String.fromCharCode(65 + diagnosisCodes.length + idx)}.</span>
        </div>
      `).join('')}
    </div>

    <!-- Section 24: Service Lines -->
    <div class="section-header">24. Procedures, Services, or Supplies</div>
    <div class="service-line service-header">
      <div class="service-cell" style="flex: 0 0 12%;">Date(s) of Service</div>
      <div class="service-cell" style="flex: 0 0 8%;">Place</div>
      <div class="service-cell" style="flex: 0 0 8%;">EMG</div>
      <div class="service-cell" style="flex: 0 0 15%;">CPT/HCPCS</div>
      <div class="service-cell" style="flex: 0 0 8%;">Modifier</div>
      <div class="service-cell" style="flex: 0 0 8%;">Dx Ptr</div>
      <div class="service-cell" style="flex: 0 0 13%;">$ Charges</div>
      <div class="service-cell" style="flex: 0 0 8%;">Days/Units</div>
      <div class="service-cell" style="flex: 0 0 20%;">Description</div>
    </div>
    ${procedureCodes.map((proc, idx) => `
      <div class="service-line">
        <div class="service-cell" style="flex: 0 0 12%;">${format(serviceDate, 'MM/dd/yy')}</div>
        <div class="service-cell" style="flex: 0 0 8%;">11</div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 15%; font-weight: bold;">${escapeHtml(proc.code)}</div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 8%;">${diagnosisPointers.slice(0, Math.min(4, diagnosisCodes.length)).join(',')}</div>
        <div class="service-cell" style="flex: 0 0 13%; font-weight: bold;">$${proc.fee.toFixed(2)}</div>
        <div class="service-cell" style="flex: 0 0 8%;">1</div>
        <div class="service-cell" style="flex: 0 0 20%; font-size: 8px;">${escapeHtml(proc.description.substring(0, 25))}${proc.description.length > 25 ? '...' : ''}</div>
      </div>
    `).join('')}
    ${Array(Math.max(0, 6 - procedureCodes.length)).fill(0).map(() => `
      <div class="service-line">
        <div class="service-cell" style="flex: 0 0 12%;"></div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 15%;"></div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 13%;"></div>
        <div class="service-cell" style="flex: 0 0 8%;"></div>
        <div class="service-cell" style="flex: 0 0 20%;"></div>
      </div>
    `).join('')}

    <!-- Totals -->
    <div class="totals-row">
      <div style="margin-right: 20px;">28. TOTAL CHARGE</div>
      <div style="font-size: 14px;">$ ${totalCharges.toFixed(2)}</div>
    </div>

    <!-- Provider Information -->
    <div class="section-header">Billing Provider Information</div>
    <div class="form-row">
      <div class="form-cell w-33">
        <div class="cell-label">33. Billing Provider Name & Address</div>
        <div class="cell-value">
          ${escapeHtml(provider?.practiceName || '')}<br/>
          ${escapeHtml(provider?.name || '')}<br/>
          ${escapeHtml(provider?.address || '')}
        </div>
      </div>
      <div class="form-cell w-33">
        <div class="cell-label">33a. NPI</div>
        <div class="cell-value">${escapeHtml(provider?.npi || '')}</div>
      </div>
      <div class="form-cell w-33">
        <div class="cell-label">25. Federal Tax I.D.</div>
        <div class="cell-value">${escapeHtml(provider?.taxId || '')}</div>
      </div>
    </div>

    <!-- Signatures -->
    <div class="signature-section">
      <div class="signature-box">
        <div class="signature-label">12. Patient's or Authorized Person's Signature</div>
        <div class="signature-line"></div>
        <div style="font-size: 8px; margin-top: 4px;">I authorize payment of medical benefits to the undersigned physician</div>
      </div>
      <div class="signature-box">
        <div class="signature-label">31. Signature of Physician or Supplier</div>
        <div class="signature-line"></div>
        <div style="font-size: 8px; margin-top: 4px;">Date: ${format(new Date(), 'MM/dd/yyyy')}</div>
      </div>
    </div>

    <div class="footer-note">
      <strong>NUCC Instruction Manual available at: www.nucc.org</strong><br/>
      Generated from GPTDoc EHR on ${format(new Date(), 'MMMM d, yyyy h:mm a')}
    </div>
  </div>

  <div class="no-print">
    <button onclick="window.print()" style="
      background: #2d9c91;
      color: white;
      border: none;
      padding: 12px 24px;
      font-size: 16px;
      border-radius: 8px;
      cursor: pointer;
    ">Print CMS-1500</button>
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
