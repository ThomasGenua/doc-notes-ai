import type { OntarioSummary } from './api/database.types';

// Fixed metric keys only. Never include statement references, category names
// or patient details, even when those values contain spreadsheet formulas.
export function periodCsv(s: OntarioSummary, version?: number) {
  if (!/^20\d{2}-(0[1-9]|1[012])$/.test(s.month) || (version != null && !Number.isSafeInteger(version)))
    throw Error('Invalid review period');
  const out = ['month,version,basis,metric,cents,count'];
  for (const key of [
    'first',
    'adjustments',
    'unmatched',
    'openReports',
    'deposits',
    'allocated',
    'variances',
    'reversed',
  ] as const) {
    const value = s.bank[key];
    if (!Number.isSafeInteger(value)) throw Error('Invalid amount');
    const count = ['reversed', 'variances', 'openReports'].includes(key);
    out.push(
      [s.month, version ?? 'preview', 'payments', key, count ? '' : value, count ? value : ''].join(','),
    );
  }
  for (const key of ['billed', 'paid', 'pending', 'corrections', 'visits'] as const) {
    const value = s.services[key];
    if (!Number.isSafeInteger(value)) throw Error('Invalid service total');
    const count = ['visits', 'corrections'].includes(key);
    out.push(
      [s.month, version ?? 'preview', 'service_dates', key, count ? '' : value, count ? value : ''].join(','),
    );
  }
  for (const r of s.programs)
    for (const key of ['expected', 'actual'] as const) {
      if (
        !['shadow', 'premium', 'incentive', 'capitation'].includes(r.program) ||
        !Number.isSafeInteger(r[key])
      )
        throw Error('Invalid program');
      out.push([s.month, version ?? 'preview', r.program, key, r[key], ''].join(','));
    }
  return out.join('\r\n') + '\r\n';
}
export function torontoMonth(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    timeZone: 'America/Toronto',
  }).formatToParts(now);
  return parts.find((p) => p.type === 'year')!.value + '-' + parts.find((p) => p.type === 'month')!.value;
}
