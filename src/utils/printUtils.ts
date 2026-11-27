import { Prescription, LabResult } from '@/types/medical';
import { format } from 'date-fns';
import { escapeHtml } from '@/lib/htmlEscape';

interface PrintOptions {
  practiceName?: string;
  practiceAddress?: string;
  practicePhone?: string;
  physicianName?: string;
  licenseNumber?: string;
}

// Print lab results
export function printLabResults(labs: LabResult[], title: string = 'Lab Results'): void {
  const tableRows = labs.map(lab => `
    <tr>
      <td>${escapeHtml(lab.patientName)}</td>
      <td>${escapeHtml(lab.testName)}</td>
      <td>${escapeHtml(lab.testCategory || '-')}</td>
      <td style="${lab.isAbnormal ? 'color: red; font-weight: bold;' : ''}">${lab.value ?? '-'} ${escapeHtml(lab.unit || '')}</td>
      <td>${escapeHtml(lab.referenceRange || '-')}</td>
      <td>${format(lab.testDate, 'MMM d, yyyy')}</td>
    </tr>
  `).join('');

  const bodyHTML = `
    <h1>${escapeHtml(title)}</h1>
    <table>
      <thead>
        <tr>
          <th>Patient</th>
          <th>Test</th>
          <th>Category</th>
          <th>Value</th>
          <th>Reference</th>
          <th>Date</th>
        </tr>
      </thead>
      <tbody>
        ${tableRows}
      </tbody>
    </table>
    <p style="margin-top: 20px; font-size: 10pt; color: #666;">
      Total: ${labs.length} result(s) • Abnormal: ${labs.filter(l => l.isAbnormal).length}
    </p>
  `;
  
  printContent(title, bodyHTML);
}

// Generate print-friendly HTML for prescription
export function generatePrescriptionPrintHTML(rx: Prescription, options: PrintOptions = {}): string {
  const {
    practiceName = 'Medical Practice',
    practiceAddress = '',
    practicePhone = '',
    physicianName = 'Physician',
    licenseNumber = '',
  } = options;

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <title>Prescription - ${escapeHtml(rx.patientName)}</title>
      <style>
        @page { size: letter; margin: 1in; }
        body { font-family: 'Times New Roman', serif; font-size: 12pt; line-height: 1.5; }
        .header { text-align: center; border-bottom: 2px solid #000; padding-bottom: 10px; margin-bottom: 20px; }
        .header h1 { margin: 0; font-size: 18pt; }
        .header p { margin: 5px 0; color: #555; }
        .patient-info { margin-bottom: 30px; }
        .patient-info strong { display: inline-block; width: 100px; }
        .rx-symbol { font-size: 24pt; font-weight: bold; margin-right: 10px; }
        .medication { font-size: 14pt; margin: 20px 0; padding: 15px; background: #f5f5f5; border-radius: 5px; }
        .medication-name { font-weight: bold; font-size: 16pt; }
        .instructions { margin: 20px 0; padding: 10px; border-left: 3px solid #000; }
        .warnings { background: #fff3cd; padding: 10px; border-radius: 5px; margin: 20px 0; }
        .signature { margin-top: 50px; }
        .signature-line { border-top: 1px solid #000; width: 300px; padding-top: 5px; }
        .footer { position: fixed; bottom: 0; width: 100%; text-align: center; font-size: 10pt; color: #666; }
        @media print { .no-print { display: none; } }
      </style>
    </head>
    <body>
      <div class="header">
        <h1>${escapeHtml(practiceName)}</h1>
        ${practiceAddress ? `<p>${escapeHtml(practiceAddress)}</p>` : ''}
        ${practicePhone ? `<p>Tel: ${escapeHtml(practicePhone)}</p>` : ''}
      </div>

      <div class="patient-info">
        <p><strong>Patient:</strong> ${escapeHtml(rx.patientName)}</p>
        <p><strong>Date:</strong> ${format(rx.createdAt, 'MMMM d, yyyy')}</p>
      </div>

      <div class="medication">
        <span class="rx-symbol">℞</span>
        <span class="medication-name">${escapeHtml(rx.medicationName)} ${escapeHtml(rx.dosage)}</span>
        <p><strong>Sig:</strong> ${escapeHtml(rx.frequency)}</p>
        ${rx.duration ? `<p><strong>Duration:</strong> ${escapeHtml(rx.duration)}</p>` : ''}
        ${rx.quantity ? `<p><strong>Dispense:</strong> #${rx.quantity}</p>` : ''}
        <p><strong>Refills:</strong> ${rx.refills}</p>
      </div>

      ${rx.instructions ? `
        <div class="instructions">
          <strong>Special Instructions:</strong>
          <p>${escapeHtml(rx.instructions)}</p>
        </div>
      ` : ''}

      ${rx.warnings.length > 0 ? `
        <div class="warnings">
          <strong>⚠ Warnings:</strong>
          <ul>
            ${rx.warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}
          </ul>
        </div>
      ` : ''}

      <div class="signature">
        <div class="signature-line">
          ${escapeHtml(physicianName)}, MD
          ${licenseNumber ? `<br><small>License: ${escapeHtml(licenseNumber)}</small>` : ''}
        </div>
      </div>

      <div class="footer">
        <p>This prescription is valid for one year from the date of issue unless otherwise specified.</p>
      </div>

      <script class="no-print">window.print();</script>
    </body>
    </html>
  `;
}

// Open print window for prescription
export function printPrescription(rx: Prescription, options?: PrintOptions): void {
  const html = generatePrescriptionPrintHTML(rx, options);
  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.write(html);
    printWindow.document.close();
  }
}

// Generic print function for any content
export function printContent(title: string, bodyHTML: string, reservedWindow?: Window): void {
  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <title>${escapeHtml(title)}</title>
      <style>
        @page { size: letter; margin: 0.75in; }
        body { font-family: Arial, sans-serif; font-size: 11pt; line-height: 1.4; }
        table { width: 100%; border-collapse: collapse; margin: 15px 0; }
        th, td { border: 1px solid #ddd; padding: 8px; text-align: left; }
        th { background: #f5f5f5; font-weight: bold; }
        h1 { font-size: 18pt; margin-bottom: 20px; }
        h2 { font-size: 14pt; margin-top: 20px; }
        .print-date { color: #666; font-size: 10pt; }
        @media print { .no-print { display: none; } }
      </style>
    </head>
    <body>
      <p class="print-date">Printed on ${format(new Date(), 'MMMM d, yyyy h:mm a')}</p>
      ${bodyHTML}
      <script class="no-print">window.print();</script>
    </body>
    </html>
  `;
  const printWindow = reservedWindow ?? window.open('', '_blank');
  if (printWindow && !printWindow.closed) {
    printWindow.document.write(html);
    printWindow.document.close();
  }
}
