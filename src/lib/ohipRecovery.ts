import type { OntarioRecovery } from '@/lib/api/database.types';

// These brackets cover every age. Empty brackets still appear in the UI and CSV.
export function recoveryBands(data: OntarioRecovery) {
  return [0, 30, 60, 90].map((minAge) => {
    const bucket = data.aging.find((b) => b.minAge === minAge);
    return {
      minAge,
      maxAge: minAge === 90 ? undefined : minAge + 29,
      label: minAge === 90 ? '90+' : `${minAge}–${minAge + 29}`,
      count: bucket?.count ?? 0,
      awaiting: bucket?.awaiting ?? 0,
      short: bucket?.short ?? 0,
      excess: bucket?.excess ?? 0,
    };
  });
}

// Allow-list the aggregates. No names, IDs, report references or raw service lines.
export function recoveryCsv(data: OntarioRecovery) {
  const rows: (string | number)[][] = [
    [
      'as_of_toronto',
      'metric',
      'min_days',
      'max_days',
      'attempts',
      'amount_cad_cents',
      'lines',
      'from_day',
      'fee_code',
      'reason',
      'distinct_claims',
      'last_report_day',
    ],
  ];
  for (const band of recoveryBands(data)) {
    for (const field of ['awaiting', 'short', 'excess'] as const) {
      rows.push([data.today, field, band.minAge, band.maxAge ?? '', '', band[field]]);
    }
    rows.push([data.today, 'affected_attempts', band.minAge, band.maxAge ?? '', band.count]);
  }
  for (const field of ['first', 'increase', 'decrease'] as const) {
    rows.push([data.today, 'recorded_' + field, '', '', '', data.week[field], '', data.week.from]);
  }
  for (const field of ['due', 'unplanned', 'upcoming'] as const) {
    rows.push([data.today, 'review_' + field, '', '', data.followUps[field]]);
  }
  for (const field of ['unmatched', 'ambiguous', 'resolved'] as const) {
    rows.push([data.today, 'import_' + field, '', '', '', '', data.imports[field]]);
  }
  for (const p of data.patterns) {
    rows.push([
      data.today,
      'rejections_365d',
      '',
      '',
      '',
      '',
      '',
      '',
      p.feeCode,
      p.reason,
      p.claims,
      p.latest,
    ]);
  }
  return rows.map((row) => rows[0].map((_, i) => row[i] ?? '').join(',')).join('\r\n') + '\r\n';
}
