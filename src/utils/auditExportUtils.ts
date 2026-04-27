import { format } from 'date-fns';

export interface AuditExportDetails {
  templateLabel?: string;
  fileName?: string;
  source?: string;
}

export interface AuditExportRow {
  id: string;
  action: string;
  tableName: string;
  recordId?: string;
  patientId?: string;
  patientName?: string;
  physicianId?: string;
  newValues?: Record<string, unknown>;
  createdAt: Date;
}

export function getAuditExportDetails(log: Pick<AuditExportRow, 'action' | 'newValues'>): AuditExportDetails | null {
  if (log.action !== 'export') return null;
  const values = log.newValues || {};
  return {
    templateLabel: typeof values.templateLabel === 'string' ? values.templateLabel : undefined,
    fileName: typeof values.fileName === 'string' ? values.fileName : undefined,
    source: typeof values.source === 'string' ? values.source.replace(/-/g, ' ') : undefined,
  };
}

export function exportAuditLogsToCSV(logs: AuditExportRow[], reportLabel = 'audit-log'): void {
  const headers = [
    'Timestamp',
    'User / Physician ID',
    'Action',
    'Record Type',
    'Record ID',
    'Patient ID',
    'Patient Name',
    'Template Used',
    'Exported Filename',
    'Source Workflow',
  ];

  const rows = logs.map(log => {
    const details = getAuditExportDetails(log);
    return [
      format(log.createdAt, 'yyyy-MM-dd HH:mm:ss'),
      log.physicianId || '',
      log.action,
      log.tableName,
      log.recordId || '',
      log.patientId || '',
      log.patientName || '',
      details?.templateLabel || '',
      details?.fileName || '',
      details?.source || '',
    ];
  });

  const csvContent = [
    headers.join(','),
    ...rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')),
  ].join('\n');

  downloadFile(csvContent, `${reportLabel}_${format(new Date(), 'yyyyMMdd_HHmm')}.csv`, 'text/csv');
}

export function printAuditSummary(logs: AuditExportRow[], title = 'Compliance Audit Summary'): void {
  const exportCount = logs.filter(log => log.action === 'export').length;
  const rows = logs.map(log => {
    const details = getAuditExportDetails(log);
    return `
      <tr>
        <td>${escapeHtml(format(log.createdAt, 'yyyy-MM-dd HH:mm'))}</td>
        <td>${escapeHtml(log.action)}</td>
        <td>${escapeHtml(log.patientName || '—')}</td>
        <td>${escapeHtml(log.tableName)}</td>
        <td>${escapeHtml(details?.templateLabel || '—')}</td>
        <td>${escapeHtml(details?.fileName || '—')}</td>
        <td>${escapeHtml(details?.source || '—')}</td>
      </tr>
    `;
  }).join('');

  const html = `
    <!doctype html>
    <html>
      <head>
        <title>${escapeHtml(title)}</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 32px; color: #111827; }
          h1 { margin: 0 0 4px; font-size: 24px; }
          .meta { color: #4b5563; margin-bottom: 24px; }
          .stats { display: flex; gap: 16px; margin-bottom: 24px; }
          .stat { border: 1px solid #d1d5db; border-radius: 8px; padding: 12px 16px; }
          .stat strong { display: block; font-size: 22px; }
          table { width: 100%; border-collapse: collapse; font-size: 12px; }
          th, td { border: 1px solid #d1d5db; padding: 8px; text-align: left; vertical-align: top; }
          th { background: #f3f4f6; }
        </style>
      </head>
      <body>
        <h1>${escapeHtml(title)}</h1>
        <div class="meta">Generated ${escapeHtml(format(new Date(), 'PPP p'))}</div>
        <div class="stats">
          <div class="stat"><strong>${logs.length}</strong>Total Events</div>
          <div class="stat"><strong>${exportCount}</strong>PDF Exports</div>
        </div>
        <table>
          <thead>
            <tr><th>Timestamp</th><th>Action</th><th>Patient</th><th>Record Type</th><th>Template</th><th>Filename</th><th>Source</th></tr>
          </thead>
          <tbody>${rows || '<tr><td colspan="7">No audit events in this report.</td></tr>'}</tbody>
        </table>
      </body>
    </html>
  `;

  const printWindow = window.open('', '_blank', 'noopener,noreferrer');
  if (!printWindow) return;
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
}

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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
