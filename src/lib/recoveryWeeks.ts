import type { RecoveryWeek } from './api/database.types';
export const cad = (cents: number) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(cents / 100);
export function recoveryCsv(weeks: RecoveryWeek[]) {
  const columns = [
    'visits',
    'unsigned',
    'missing',
    'conflicts',
    'rejected',
    'submissions',
    'outstanding',
    'recovered',
    'clinicians',
  ] as const;
  const rows = weeks.map((w) => {
    const counts = columns.map((key) => w[key]);
    if (
      ![w.start, w.finish].every((day) => /^\d{4}-\d{2}-\d{2}$/.test(day)) ||
      !counts.every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      throw new Error('Invalid report data');
    return [w.start, w.finish, ...counts].join(',');
  });
  return (
    [
      'service_week_from,through,visits,unsigned,missing_decision,conflicting,rejected,partner_claims,outstanding_cad_cents,recovered_cad_cents,clinicians',
      ...rows,
    ].join('\r\n') + '\r\n'
  );
}
export function downloadReport(fileName: string, text: string, type: string) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(new Blob([text], { type }));
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
