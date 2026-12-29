import type { OntarioDeposits } from './api/database.types';

type Credit = { day: string; reference: string; amount: number };
const fail = (): never => {
  throw new Error('Invalid statement');
};
function records(raw: string, header: string) {
  const [first, ...lines] = raw.trim().split(/\r?\n/);
  if (raw.length > 500000 || first?.trim().toLowerCase() !== header || !lines.length || lines.length > 2000)
    fail();
  const ids = new Set<string>();
  return lines.map((line) => {
    const fields = line.split(',').map((x) => x.trim().replace(/^"([^"]*)"$/, '$1'));
    const ref = fields[1] ?? '';
    if (
      fields.length !== header.split(',').length ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,63}$/.test(ref) ||
      ids.has(ref.toLowerCase())
    )
      fail();
    ids.add(ref.toLowerCase());
    return fields;
  });
}
function cents(value: string) {
  if (!/^-?\d{1,10}(\.\d{1,2})?$/.test(value)) return fail();
  const [whole, decimal = ''] = value.replace('-', '').split('.');
  return (value.startsWith('-') ? -1 : 1) * (Number(whole) * 100 + Number(decimal.padEnd(2, '0')));
}
export function readBank(raw: string, today: string): Credit[] {
  return records(raw, 'date,reference,amount').map(([day, reference, amount]) => {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      day > today ||
      new Date(day).toISOString().slice(0, 10) !== day ||
      !cents(amount)
    )
      fail();
    return { day, reference, amount: cents(amount) };
  });
}
export function reconcile(credits: Credit[], data: OntarioDeposits) {
  // Only suggest unique one- or two-report matches within 30 days. Count collisions
  // across the entire statement before offering a selection to the user.
  const posted = new Map(
    [...(data.statement?.posted ?? []), ...data.history.filter((h) => !h.reversed)].map(
      (h) => [h.reference.toLowerCase(), h] as const,
    ),
  );
  const incomplete = data.more || (data.statement?.truncated ?? true);
  const hits = new Map<string, number>(),
    groups = new Map<number, Map<number, Credit[]>>();
  const options = new Map<Credit, string[][]>();
  for (const c of credits) {
    if (posted.has(c.reference.toLowerCase())) continue;
    const days = groups.get(c.amount) ?? new Map<number, Credit[]>(),
      stamp = Date.parse(c.day);
    const list = days.get(stamp) ?? [];
    list.push(c);
    days.set(stamp, list);
    groups.set(c.amount, days);
  }
  function consider(amount: number, day: string, oldest: string, keys: string[]) {
    const days = groups.get(amount);
    if (!days) return;
    const through = Date.parse(oldest) + 30 * 86400000;
    for (let date = Date.parse(day); date <= through; date += 86400000) {
      const matches = days.get(date);
      if (!matches) continue;
      const c = matches[0];
      const found = options.get(c) ?? [];
      if (found.length < 2) {
        found.push(keys);
        options.set(c, found);
      }
      for (const k of keys) hits.set(k, (hits.get(k) ?? 0) + matches.length);
    }
  }
  const sorted = [...data.reports].sort((a, b) => a.day.localeCompare(b.day));
  // Group equal amounts and dates so repeated values do not trigger a cubic scan.
  const sets = new Map<string, typeof sorted>();
  for (const r of sorted) {
    const k = r.day + '/' + r.amount;
    const items = sets.get(k) ?? [];
    items.push(r);
    sets.set(k, items);
  }
  const buckets = [...sets.values()];
  for (const [i, a] of buckets.entries()) {
    const r = a[0];
    for (const v of a) consider(v.amount, v.day, v.day, [v.key]);
    for (let j = i; j < buckets.length; j++) {
      const b = buckets[j],
        s = b[0];
      if (Date.parse(s.day) - Date.parse(r.day) > 30 * 86400000) break;
      if (!groups.has(r.amount + s.amount)) continue;
      if (i === j && a.length < 2) continue;
      const all = (i === j ? a : [...a, ...b]).map((v) => v.key);
      consider(r.amount + s.amount, s.day, r.day, all);
      if (all.length > 2) consider(r.amount + s.amount, s.day, r.day, all);
    }
  }
  const rows = credits.map((c) => {
    // A previously posted row must never inherit another row's candidates
    // when the two happen to have the same date and amount.
    const prior = posted.get(c.reference.toLowerCase());
    const group = groups.get(c.amount)?.get(Date.parse(c.day));
    const opts = prior ? [] : (options.get(group?.[0] ?? c) ?? []);
    const unique =
      !incomplete && group?.length === 1 && opts.length === 1 && opts[0].every((k) => hits.get(k) === 1);
    const status: 'posted' | 'conflict' | 'suggested' | 'manual' = prior
      ? prior.day === c.day && prior.actual === c.amount
        ? 'posted'
        : 'conflict'
      : unique
        ? 'suggested'
        : 'manual';
    return {
      ...c,
      keys: unique ? opts[0] : [],
      status,
      prior,
      ambiguous: !incomplete && opts.length > 0 && !unique,
    };
  });
  const totals = { all: 0, posted: 0, conflict: 0, suggested: 0, manual: 0 };
  const counts = { ...totals };
  for (const row of rows) {
    counts.all++;
    counts[row.status]++;
    totals.all += row.amount;
    totals[row.status] += row.amount;
  }
  return {
    rows,
    counts,
    totals,
    incomplete,
    missing: sorted.filter(
      (r) => !hits.has(r.key) && Date.parse(data.today) - Date.parse(r.day) >= 14 * 86400000,
    ),
  };
}

export const rosterHeaders = { expected: 'expected,token', paid: 'paid,token,outside,incentive' } as const;
export function rosterFile(raw: string, kind: keyof typeof rosterHeaders) {
  return records(raw, rosterHeaders[kind]).map(([amount, token, outside = '0', incentive = '0']) => {
    const [value, deduction, bonus] = [amount, outside, incentive].map(cents);
    if (Math.min(value, deduction, bonus) < 0 || /^\d{10}[A-Za-z]{0,2}$/.test(token)) fail();
    return { token: token.toUpperCase(), value, deduction, bonus };
  });
}

export function rosterReview(expected: ReturnType<typeof rosterFile>, paid: ReturnType<typeof rosterFile>) {
  const totals = { expected: 0, actual: 0, deductions: 0, incentives: 0 };
  const roster = new Map(expected.map((r) => [r.token, r]));
  const statement = new Map(paid.map((r) => [r.token, r]));
  const rows = [...new Set([...roster.keys(), ...statement.keys()])].map((token) => {
    const enrolled = roster.get(token),
      payment = statement.get(token);
    const target = enrolled?.value ?? 0,
      received = payment?.value ?? 0,
      other = payment?.deduction ?? 0,
      bonus = payment?.bonus ?? 0;
    totals.expected += target;
    totals.actual += received - other + bonus;
    totals.deductions += other;
    totals.incentives += bonus;
    return {
      token,
      missing: !enrolled || !payment,
      target,
      received,
      other,
      bonus,
      net: received - other + bonus,
      variance: received - target,
    };
  });
  return {
    totals,
    exceptions: rows
      .filter((r) => r.missing || r.variance || r.other)
      .sort((a, b) => a.variance - b.variance),
  };
}
