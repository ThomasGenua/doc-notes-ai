// Patient Billing Statement Generator
import { escapeHtml } from "@/lib/htmlEscape";

export interface StatementLine {
  serviceDate: string;
  description: string;
  cptCode?: string;
  chargedAmount: number;
  insurancePaid: number;
  adjustments: number;
  patientResponsibility: number;
}

export interface PatientStatement {
  statementDate: string;
  statementNumber: string;
  dueDate: string;
  patient: {
    name: string;
    accountNumber: string;
    address?: string;
    phone?: string;
  };
  practice: {
    name: string;
    address: string;
    phone: string;
    taxId?: string;
    npi?: string;
  };
  lines: StatementLine[];
  previousBalance: number;
  paymentsReceived: number;
  newCharges: number;
  totalDue: number;
  paymentInstructions?: string;
}

export function generateStatementNumber(): string {
  const timestamp = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `STMT-${timestamp}-${random}`;
}

export function calculateStatementTotals(lines: StatementLine[]): {
  totalCharges: number;
  totalInsurancePaid: number;
  totalAdjustments: number;
  totalPatientResponsibility: number;
} {
  return lines.reduce(
    (acc, line) => ({
      totalCharges: acc.totalCharges + line.chargedAmount,
      totalInsurancePaid: acc.totalInsurancePaid + line.insurancePaid,
      totalAdjustments: acc.totalAdjustments + line.adjustments,
      totalPatientResponsibility: acc.totalPatientResponsibility + line.patientResponsibility,
    }),
    { totalCharges: 0, totalInsurancePaid: 0, totalAdjustments: 0, totalPatientResponsibility: 0 }
  );
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(amount);
}

export function generateStatementHTML(statement: PatementStatement): string {
  const totals = calculateStatementTotals(statement.lines);

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Patient Statement - ${escapeHtml(statement.patient.name)}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: Arial, sans-serif; font-size: 12px; line-height: 1.4; color: #333; }
    .container { max-width: 8.5in; margin: 0 auto; padding: 0.5in; }
    
    .header { display: flex; justify-content: space-between; margin-bottom: 30px; padding-bottom: 20px; border-bottom: 2px solid #2563eb; }
    .practice-info { text-align: left; }
    .practice-name { font-size: 20px; font-weight: bold; color: #2563eb; margin-bottom: 5px; }
    .statement-info { text-align: right; }
    .statement-title { font-size: 24px; font-weight: bold; color: #1e40af; margin-bottom: 10px; }
    
    .billing-section { display: flex; justify-content: space-between; margin-bottom: 30px; }
    .billing-box { background: #f8fafc; padding: 15px; border-radius: 8px; width: 48%; }
    .billing-box h3 { font-size: 11px; text-transform: uppercase; color: #64748b; margin-bottom: 8px; letter-spacing: 0.5px; }
    .billing-box p { margin-bottom: 3px; }
    
    .summary-box { background: #eff6ff; border: 2px solid #2563eb; border-radius: 8px; padding: 20px; margin-bottom: 30px; }
    .summary-title { font-size: 16px; font-weight: bold; color: #1e40af; margin-bottom: 15px; }
    .summary-row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #bfdbfe; }
    .summary-row:last-child { border-bottom: none; }
    .summary-row.total { font-size: 18px; font-weight: bold; color: #1e40af; background: #dbeafe; margin: 10px -20px -20px; padding: 15px 20px; border-radius: 0 0 6px 6px; }
    
    table { width: 100%; border-collapse: collapse; margin-bottom: 30px; }
    thead { background: #1e40af; color: white; }
    th { padding: 12px 8px; text-align: left; font-weight: 600; font-size: 11px; text-transform: uppercase; }
    th.amount { text-align: right; }
    td { padding: 10px 8px; border-bottom: 1px solid #e2e8f0; }
    td.amount { text-align: right; font-family: monospace; }
    tr:nth-child(even) { background: #f8fafc; }
    tfoot { background: #f1f5f9; font-weight: bold; }
    tfoot td { border-top: 2px solid #1e40af; }
    
    .payment-section { display: flex; gap: 30px; margin-top: 30px; padding-top: 20px; border-top: 2px solid #e2e8f0; }
    .payment-instructions { flex: 1; }
    .payment-instructions h3 { font-size: 14px; font-weight: bold; color: #1e40af; margin-bottom: 10px; }
    .payment-instructions ul { margin-left: 20px; }
    .payment-instructions li { margin-bottom: 5px; }
    
    .payment-stub { flex: 1; background: #f8fafc; border: 1px dashed #94a3b8; padding: 15px; border-radius: 8px; }
    .payment-stub h3 { font-size: 14px; font-weight: bold; margin-bottom: 10px; text-align: center; }
    .payment-stub .amount-due { font-size: 24px; font-weight: bold; color: #1e40af; text-align: center; margin: 15px 0; }
    .payment-stub .account { text-align: center; margin-bottom: 10px; }
    
    .footer { margin-top: 40px; text-align: center; color: #64748b; font-size: 10px; padding-top: 20px; border-top: 1px solid #e2e8f0; }
    
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .container { padding: 0; }
      .payment-stub { page-break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="practice-info">
        <div class="practice-name">${escapeHtml(statement.practice.name)}</div>
        <div>${escapeHtml(statement.practice.address)}</div>
        <div>Phone: ${escapeHtml(statement.practice.phone)}</div>
        ${statement.practice.taxId ? `<div>Tax ID: ${escapeHtml(statement.practice.taxId)}</div>` : ''}
        ${statement.practice.npi ? `<div>NPI: ${escapeHtml(statement.practice.npi)}</div>` : ''}
      </div>
      <div class="statement-info">
        <div class="statement-title">PATIENT STATEMENT</div>
        <div><strong>Statement #:</strong> ${statement.statementNumber}</div>
        <div><strong>Statement Date:</strong> ${statement.statementDate}</div>
        <div><strong>Due Date:</strong> ${statement.dueDate}</div>
      </div>
    </div>
    
    <div class="billing-section">
      <div class="billing-box">
        <h3>Bill To</h3>
        <p><strong>${escapeHtml(statement.patient.name)}</strong></p>
        ${statement.patient.address ? `<p>${escapeHtml(statement.patient.address)}</p>` : ''}
        ${statement.patient.phone ? `<p>Phone: ${escapeHtml(statement.patient.phone)}</p>` : ''}
      </div>
      <div class="billing-box">
        <h3>Account Information</h3>
        <p><strong>Account #:</strong> ${escapeHtml(statement.patient.accountNumber)}</p>
        <p><strong>Previous Balance:</strong> ${formatCurrency(statement.previousBalance)}</p>
        <p><strong>Payments Received:</strong> ${formatCurrency(statement.paymentsReceived)}</p>
      </div>
    </div>
    
    <div class="summary-box">
      <div class="summary-title">Account Summary</div>
      <div class="summary-row">
        <span>Previous Balance:</span>
        <span>${formatCurrency(statement.previousBalance)}</span>
      </div>
      <div class="summary-row">
        <span>Payments/Credits:</span>
        <span>-${formatCurrency(statement.paymentsReceived)}</span>
      </div>
      <div class="summary-row">
        <span>New Charges:</span>
        <span>${formatCurrency(totals.totalPatientResponsibility)}</span>
      </div>
      <div class="summary-row total">
        <span>Amount Due:</span>
        <span>${formatCurrency(statement.totalDue)}</span>
      </div>
    </div>
    
    <table>
      <thead>
        <tr>
          <th>Date</th>
          <th>Description</th>
          <th>CPT</th>
          <th class="amount">Charges</th>
          <th class="amount">Insurance Paid</th>
          <th class="amount">Adjustments</th>
          <th class="amount">Your Balance</th>
        </tr>
      </thead>
      <tbody>
        ${statement.lines.map(line => `
          <tr>
            <td>${line.serviceDate}</td>
            <td>${escapeHtml(line.description)}</td>
            <td>${escapeHtml(line.cptCode || '-')}</td>
            <td class="amount">${formatCurrency(line.chargedAmount)}</td>
            <td class="amount">${formatCurrency(line.insurancePaid)}</td>
            <td class="amount">${formatCurrency(line.adjustments)}</td>
            <td class="amount">${formatCurrency(line.patientResponsibility)}</td>
          </tr>
        `).join('')}
      </tbody>
      <tfoot>
        <tr>
          <td colspan="3"><strong>Totals</strong></td>
          <td class="amount">${formatCurrency(totals.totalCharges)}</td>
          <td class="amount">${formatCurrency(totals.totalInsurancePaid)}</td>
          <td class="amount">${formatCurrency(totals.totalAdjustments)}</td>
          <td class="amount">${formatCurrency(totals.totalPatientResponsibility)}</td>
        </tr>
      </tfoot>
    </table>
    
    <div class="payment-section">
      <div class="payment-instructions">
        <h3>Payment Options</h3>
        <ul>
          <li>Pay online at our patient portal</li>
          <li>Mail check to address shown above</li>
          <li>Call our billing department to pay by phone</li>
          <li>Pay in person at your next visit</li>
        </ul>
        ${statement.paymentInstructions ? `<p style="margin-top: 15px;">${escapeHtml(statement.paymentInstructions)}</p>` : ''}
        <p style="margin-top: 15px; color: #64748b;">
          Questions about your bill? Contact our billing department at ${escapeHtml(statement.practice.phone)}
        </p>
      </div>

      <div class="payment-stub">
        <h3>✂ Payment Stub</h3>
        <div class="account">
          <div><strong>Account #:</strong> ${escapeHtml(statement.patient.accountNumber)}</div>
          <div>${escapeHtml(statement.patient.name)}</div>
        </div>
        <div class="amount-due">${formatCurrency(statement.totalDue)}</div>
        <div style="text-align: center; font-size: 11px; color: #64748b;">
          Please return this stub with your payment
        </div>
      </div>
    </div>
    
    <div class="footer">
      <p>Thank you for choosing ${escapeHtml(statement.practice.name)} for your healthcare needs.</p>
      <p>This statement reflects charges processed as of ${statement.statementDate}. Insurance payments received after this date will be credited to your account.</p>
    </div>
  </div>
</body>
</html>
  `;
}

// Fix TypeScript typo
export type PatementStatement = PatientStatement;

export function printStatement(statement: PatientStatement): void {
  const html = generateStatementHTML(statement);
  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.onload = () => {
      printWindow.print();
    };
  }
}

export function downloadStatementPDF(statement: PatientStatement): void {
  // For a real PDF, you'd use a library like jsPDF
  // For now, we'll trigger a print dialog which allows saving as PDF
  printStatement(statement);
}

export function exportStatementsToCSV(statements: PatientStatement[]): string {
  const headers = [
    'Statement Number',
    'Statement Date',
    'Due Date',
    'Patient Name',
    'Account Number',
    'Previous Balance',
    'Payments Received',
    'New Charges',
    'Total Due',
  ];

  const rows = statements.map(s => [
    s.statementNumber,
    s.statementDate,
    s.dueDate,
    s.patient.name,
    s.patient.accountNumber,
    s.previousBalance.toFixed(2),
    s.paymentsReceived.toFixed(2),
    s.newCharges.toFixed(2),
    s.totalDue.toFixed(2),
  ]);

  const csvContent = [
    headers.join(','),
    ...rows.map(row => row.map(cell => `"${cell}"`).join(',')),
  ].join('\n');

  return csvContent;
}
