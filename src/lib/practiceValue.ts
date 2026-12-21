import type { ClinicMetric } from './api/database.types';

export function practiceValue(rows: ClinicMetric[]) {
  const observed = rows.filter((r) => r.saved != null && r.samples > 0);
  const sum = (pick: (r: ClinicMetric) => number) => rows.reduce((n, r) => n + pick(r), 0);
  const measured = sum((r) => r.measured ?? 0);
  return {
    clinicians: rows.length,
    signed: sum((r) => r.signed),
    assisted: sum((r) => r.assisted),
    open: sum((r) => r.outstanding),
    recovered: sum((r) => Number(r.recovered) + Number(r.localRecovery ?? 0)),
    minutes: observed.length ? observed.reduce((total, r) => total + Number(r.saved), 0).toFixed(1) : '',
    samples: observed.reduce((total, r) => total + r.samples, 0),
    measured,
    review: measured ? sum((r) => r.reviewedMinutes ?? 0).toFixed(1) : '',
    editsMeasured: sum((r) => r.editsMeasured ?? 0),
    edited: sum((r) => r.edited ?? 0),
    unbilled: rows.some((r) => r.unbilled == null) ? null : sum((r) => r.unbilled ?? 0),
  };
}

// The cost must cover the same sample as the observations. Recorded
// reimbursements remain separate and are never attributed to the software.
export function timeReturn(minutes: string, hourly: string, costs: string) {
  const amount = /^\d{1,7}(?:\.\d{1,2})?$/;
  if (
    !minutes ||
    !Number.isFinite(Number(minutes)) ||
    !amount.test(hourly) ||
    !amount.test(costs) ||
    Number(costs) <= 0 ||
    Number(hourly) <= 0
  )
    return null;
  const value = Math.round((Number(minutes) * Math.round(Number(hourly) * 100)) / 60);
  const cost = Math.round(Number(costs) * 100);
  return { netCents: value - cost, percent: (((value - cost) * 100) / cost).toFixed(1) };
}
