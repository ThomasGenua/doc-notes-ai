export type PaymentSample = { age: number; delay: number | null; billed: number; paid: number };

// What fraction of comparable outstanding billed dollars had a first report
// paying them within 30 days? Include unpaid and rejected observations as zeros.
// Cohorts have a full 30 days of follow-up. Compare independent historical halves.
export function forecast(samples: PaymentSample[]) {
  const balances = new Map<number, number>();
  for (const sample of samples)
    if (sample.delay === null) balances.set(sample.age, (balances.get(sample.age) ?? 0) + sample.billed);
  const ordered = [...samples].sort((a, b) => a.age - b.age);
  return [...balances]
    .sort(([a], [b]) => a - b)
    .map(([from, balance]) => {
      const history = ordered.filter(
        (r) => r.billed > 0 && r.age >= from + 30 && (r.delay === null || r.delay > from),
      );
      function estimate(rows: typeof history) {
        const billed = rows.reduce((n, r) => n + r.billed, 0);
        return Math.round(
          (balance *
            rows.reduce(
              (n, r) => n + (r.delay != null && r.delay <= from + 30 ? Math.min(r.paid, r.billed) : 0),
              0,
            )) /
            billed,
        );
      }
      const half = Math.floor(history.length / 2);
      const range =
        half < 5
          ? null
          : [estimate(history.slice(0, half)), estimate(history.slice(half))].sort((a, b) => a - b);
      return { from, balance, samples: history.length, range, estimate: range ? estimate(history) : null };
    });
}
