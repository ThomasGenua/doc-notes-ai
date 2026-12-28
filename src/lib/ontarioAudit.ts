import { z } from 'zod';
import { reviewOntarioHistory } from './provinces';

export const auditHeaders = {
  services:
    'visit,member,date,model,line,revision,code,units,minutes,billed_cents,outcome,paid_cents,reason,remit',
  deposits: 'remit,amount_cents',
  roster: 'member,model,enrolled,through,month,program,expected_cents,paid_cents',
};
export type AuditFile = keyof typeof auditHeaders | 'rules';
export type AuditFiles = Partial<Record<AuditFile, string>>;
export const auditDay = (day: string, delta = 0) =>
  new Date(Date.parse(day) + delta * 86400000).toISOString().slice(0, 10);
const date = z.iso.date().refine((v) => /^20/.test(v));
const money = z
  .string()
  .regex(/^(0|[1-9]\d{0,8})$/)
  .transform(Number);
const positive = z
  .string()
  .regex(/^[1-9]\d{0,4}$/)
  .transform(Number);
const member = z.string().regex(/^M-[A-F0-9]{4,16}$/);
const remit = z.string().regex(/^R-[A-F0-9]{4,16}$/);
const fee = z.string().regex(/^[A-Z]\d{3}[A-Z]$/);
const model = z.enum(['FHO', 'FHN']);
const service = z
  .object({
    visit: z.string().regex(/^V-[A-F0-9]{4,16}$/),
    member,
    date,
    model: z.enum(['FFS', 'FHO', 'FHN']),
    line: positive,
    revision: positive,
    code: fee.or(z.literal('')),
    units: z
      .string()
      .regex(/^(0|[1-9]\d?)$/)
      .transform(Number),
    minutes: z.union([z.literal('').transform(() => null), positive.pipe(z.number().max(1440))]),
    billed_cents: money,
    outcome: z.enum(['unbilled', 'submitted', 'rejected', 'adjusted', 'paid', 'shadow', 'void']),
    paid_cents: money,
    reason: z.string().regex(/^[A-Z0-9]{0,12}$/),
    remit: remit.or(z.literal('')),
  })
  .refine((s) => {
    const settled = s.outcome === 'paid' || s.outcome === 'adjusted';
    if (!settled && (s.paid_cents || s.remit)) return false;
    if (s.outcome === 'unbilled') return !s.code && !s.units && !s.billed_cents && !s.reason;
    if (!s.code || !s.units) return false;
    if (s.outcome === 'shadow') return s.model !== 'FFS' && !s.billed_cents;
    if (s.outcome === 'void') return true;
    return (
      !!s.billed_cents &&
      (s.outcome !== 'paid' || s.paid_cents === s.billed_cents) &&
      (!['adjusted', 'rejected'].includes(s.outcome) || !!s.reason)
    );
  });
const bank = z.object({ remit, amount_cents: money });
const roster = z
  .object({
    member,
    model,
    enrolled: date,
    through: date.or(z.literal('')),
    month: z.string().regex(/^20\d{2}-(0[1-9]|1[012])$/),
    program: z.enum(['capitation', 'incentive', 'premium', 'shadow']),
    expected_cents: money,
    paid_cents: money,
  })
  .refine((r) => !r.through || r.enrolled <= r.through);
const rule = z
  .object({
    code: fee,
    unitCents: z.int().min(1).max(999999).optional(),
    maxUnits: z.int().min(1).max(99).optional(),
    minutesPerUnit: z.int().min(1).max(1440).optional(),
    frequency: z
      .object({ days: z.int().min(1).max(365), maxUnits: z.int().min(1).max(9999) })
      .strict()
      .optional(),
    requiresAny: z.array(fee).max(50).optional(),
    excludes: z.array(fee).max(200).optional(),
    // Existing fee books also contain explanatory fields.
    description: z.string().max(200).optional(),
    requires: z.array(z.string().max(50)).max(5).optional(),
    requirements: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
    review: z
      .object({ phrases: z.array(z.string().max(100)).max(10), withAny: z.array(fee).max(50).optional() })
      .strict()
      .optional(),
  })
  .strict()
  .refine(
    (r) =>
      !r.requiresAny?.includes(r.code) &&
      !r.excludes?.includes(r.code) &&
      !r.requiresAny?.some((c) => r.excludes?.includes(c)),
  );
const terms = z
  .array(
    z
      .object({
        from: date,
        through: date,
        source: z.string().trim().min(1).max(200),
        codes: z.array(rule).min(1).max(15000),
        initial: z.unknown().optional(),
        resubmitDays: z.unknown().optional(),
        diagnoses: z.unknown().optional(),
        rejections: z
          .record(z.string().regex(/^[A-Z0-9]{1,12}$/), z.string().trim().min(1).max(200))
          .optional(),
      })
      .strict(),
  )
  .min(1)
  .max(40);
export class AuditInputError extends Error {
  constructor(
    public file: AuditFile | 'date',
    public row: number,
  ) {
    super(file + ' ' + row);
  }
}
function read<T>(files: AuditFiles, kind: keyof typeof auditHeaders, schema: z.ZodType<T>): T[] {
  const text = files[kind];
  if (text === undefined && kind !== 'services') return [];
  if (!text || text.length > 8 * 1024 * 1024) throw new AuditInputError(kind, 1);
  const lines = text
    .replace(/^\uFEFF/, '')
    .replace(/(\r?\n)+$/, '')
    .split(/\r?\n/);
  if (lines.length > 50001 || lines.shift() !== auditHeaders[kind] || (kind === 'services' && !lines.length))
    throw new AuditInputError(kind, 1);
  const fields = auditHeaders[kind].split(',');
  return lines.map((line, n) => {
    const cells = line.split(',');
    if (cells.length !== fields.length || /\d{10}/.test(line)) throw new AuditInputError(kind, n + 2);
    const r = schema.safeParse(Object.fromEntries(fields.map((f, i) => [f, cells[i]])));
    if (!r.success) throw new AuditInputError(kind, n + 2);
    return r.data;
  });
}
function rules(text?: string) {
  if (text === undefined) return [];
  try {
    if (text.length > 8388608) throw Error();
    const periods = terms.parse(JSON.parse(text)).sort((a, b) => a.from.localeCompare(b.from));
    return periods.map((p, i) => {
      const index = new Map(p.codes.map((c) => [c.code, c]));
      if (p.from > p.through || (i && periods[i - 1].through >= p.from) || index.size !== p.codes.length)
        throw Error();
      for (const c of p.codes) {
        const companions = c.requiresAny ?? c.review?.withAny ?? [];
        if (
          new Set(companions).size !== companions.length ||
          companions.some(
            (k) =>
              !index.has(k) ||
              k === c.code ||
              c.excludes?.includes(k) ||
              index.get(k)?.excludes?.includes(c.code),
          )
        )
          throw Error();
      }
      return { ...p, index };
    });
  } catch {
    throw new AuditInputError('rules', 1);
  }
}
export type Service = z.infer<typeof service>;
export type AuditFlag =
  | ReturnType<typeof reviewOntarioHistory>[number]
  | 'duplicate'
  | 'roster'
  | 'unpriced'
  | 'unbilled'
  | 'submitted'
  | 'rejected'
  | 'short'
  | 'excess'
  | 'unmatched'
  | 'difference'
  | 'program'
  | 'outside';
export interface AuditIssue {
  key: string;
  category: 'services' | 'deposits' | 'roster';
  flags: AuditFlag[];
  label: string;
  day: string;
  billed: number;
  paid: number;
  source?: string;
  service?: Service;
  history?: Service[];
  usage?: number;
  requirements?: string[];
  guidance?: string;
  description?: string;
}
const lineId = (s: Service) => s.visit + '/' + s.line;
const compare = (a: Service, b: Service) =>
  a.date.localeCompare(b.date) || a.visit.localeCompare(b.visit) || a.line - b.line;
function current(rows: Service[]) {
  const visits = new Map<string, string>(),
    attempts = new Map<string, Map<number, Service>>();
  let replays = 0;
  rows.forEach((s, i) => {
    const identity = [s.member, s.date, s.model].join('/');
    if (visits.has(s.visit) && visits.get(s.visit) !== identity) throw new AuditInputError('services', i + 2);
    visits.set(s.visit, identity);
    const k = lineId(s),
      group = attempts.get(k) ?? new Map<number, Service>(),
      old = group.get(s.revision);
    if (old && JSON.stringify(old) !== JSON.stringify(s)) throw new AuditInputError('services', i + 2);
    if (old) replays++;
    group.set(s.revision, s);
    attempts.set(k, group);
  });
  const lines: Service[] = [],
    history = new Map<string, Service[]>();
  const unbilled = new Set<string>(),
    seen = new Set<string>();
  for (const [key, group] of attempts) {
    const sorted = [...group.values()].sort((a, b) => b.revision - a.revision);
    const s = sorted[0];
    history.set(key, sorted);
    if (s.outcome === 'void') continue;
    if (unbilled.has(s.visit) || (seen.has(s.visit) && s.outcome === 'unbilled'))
      throw new AuditInputError('services', rows.indexOf(s) + 2);
    if (s.outcome === 'unbilled') unbilled.add(s.visit);
    seen.add(s.visit);
    lines.push(s);
  }
  return { lines: lines.sort(compare), history, replays };
}

// Include voids here so that a later reversal cannot be mistaken for an absent line.
export function latestServices(csv: string) {
  const { history } = current(read({ services: csv }, 'services', service));
  return new Map(Array.from(history, ([key, rows]) => [key, rows[0]]));
}

// Compare the latest state of each line. Prior reports remain reviewable but never add cash.
export function auditHistory(files: AuditFiles, end: string, coverage?: string) {
  if (!date.safeParse(end).success) throw new AuditInputError('date', 0);
  const historyFrom = coverage ?? auditDay(end, -89);
  if (!date.safeParse(historyFrom).success) throw new AuditInputError('date', 0);
  const start = auditDay(end, -89);
  if (historyFrom > start || historyFrom < auditDay(start, -364)) throw new AuditInputError('date', 0);
  const rows = read(files, 'services', service),
    deposits = read(files, 'deposits', bank),
    plans = read(files, 'roster', roster),
    periods = rules(files.rules);
  const { lines, history, replays } = current(rows);
  const issues: AuditIssue[] = [],
    receipts = new Map<string, number>(),
    members = new Map<string, string>();
  const summary = {
    visits: 0,
    lines: 0,
    unbilled: 0,
    submitted: 0,
    rejected: 0,
    short: 0,
    excess: 0,
    paid: 0,
    billed: 0,
    pending: 0,
    shadow: 0,
    decided: 0,
    denied: 0,
    differences: 0,
    expected: 0,
    programPaid: 0,
    rostered: 0,
    unlinked: 0,
    excluded: 0,
    replays,
  };
  const enrolled = new Set<string>();
  const planKeys = new Set<string>();
  const rosterSummary = new Map<
    string,
    { model: string; program: string; expected: number; paid: number; entries: number }
  >();
  for (const [i, p] of plans.entries()) {
    const key = [p.member, p.month, p.program].join('/');
    if (planKeys.has(key)) throw new AuditInputError('roster', i + 2);
    planKeys.add(key);
    if (p.month < start.slice(0, 7) || p.month > end.slice(0, 7)) continue;
    const active =
      p.enrolled.slice(0, 7) <= p.month &&
      p.enrolled <= end &&
      (!p.through || p.through.slice(0, 7) >= p.month);
    const flags: AuditFlag[] = [];
    if (!active) flags.push('outside');
    if (p.expected_cents !== p.paid_cents) flags.push('program');
    const memberMonth = p.member + '/' + p.month,
      value = [p.model, p.enrolled, p.through].join('/');
    if (members.has(memberMonth) && members.get(memberMonth) !== value)
      throw new AuditInputError('roster', i + 2);
    members.set(memberMonth, value);
    if (active) enrolled.add(p.member);
    summary.expected += p.expected_cents;
    summary.programPaid += p.paid_cents;
    const group = p.model + '/' + p.program;
    const item = rosterSummary.get(group) ?? {
      model: p.model,
      program: p.program,
      expected: 0,
      paid: 0,
      entries: 0,
    };
    item.expected += p.expected_cents;
    item.paid += p.paid_cents;
    item.entries++;
    rosterSummary.set(group, item);
    if (flags.length)
      issues.push({
        key,
        category: 'roster',
        flags,
        label: p.model + ' · ' + p.program,
        day: p.month,
        billed: p.expected_cents,
        paid: p.paid_cents,
      });
  }
  summary.rostered = enrolled.size;
  const byDay = new Map<string, Map<string, number>>(),
    byCode = new Map<string, Service[]>();
  const inRange = (s: Service) => s.date >= start && s.date <= end;
  for (const s of lines) {
    if (s.date < historyFrom || s.date > end) {
      summary.excluded++;
      continue;
    }
    if (!s.code) continue;
    const dayKey = s.member + '/' + s.date,
      fees = byDay.get(dayKey) ?? new Map<string, number>();
    fees.set(s.code, (fees.get(s.code) ?? 0) + 1);
    byDay.set(dayKey, fees);
    const k = s.member + '/' + s.code,
      list = byCode.get(k) ?? [];
    list.push(s);
    byCode.set(k, list);
  }
  // Prefix sums and binary search keep frequent codes linearithmic on large exports.
  const cumulative = new Map<string, number[]>();
  for (const [id, activity] of byCode) {
    const sums = [0];
    for (const row of activity) sums.push(sums[sums.length - 1] + row.units);
    cumulative.set(id, sums);
  }
  const at = (id: string, before: string) => {
    const activity = byCode.get(id)!;
    let low = 0,
      high = activity.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (activity[mid].date < before) low = mid + 1;
      else high = mid;
    }
    return cumulative.get(id)![low];
  };
  const patterns = new Map<string, { code: string; reason: string; count: number; amount: number }>();
  const visits = new Set<string>();
  const unlinked: Service[] = [];
  for (const s of lines.filter(inRange)) {
    const key = lineId(s);
    visits.add(s.visit);
    const flags: AuditFlag[] = [];
    const { billed_cents: b, paid_cents: p } = s;
    if (s.model !== 'FFS') {
      const enrollment = members.get(s.member + '/' + s.date.slice(0, 7))?.split('/');
      if (
        !enrollment ||
        enrollment[0] !== s.model ||
        enrollment[1] > s.date ||
        (enrollment[2] && enrollment[2] < s.date)
      )
        flags.push('roster');
    }
    let source: string | undefined,
      usage: number | undefined,
      requirements: string[] | undefined,
      guidance: string | undefined,
      description: string | undefined;
    if (s.outcome === 'unbilled') {
      summary.unbilled++;
      flags.push('unbilled');
    } else {
      summary.lines++;
      summary.billed += b;
      summary.paid += p;
      const fees = byDay.get(s.member + '/' + s.date)!;
      if (fees.get(s.code)! > 1) flags.push('duplicate');
      const period = periods.find((r) => r.from <= s.date && s.date <= r.through);
      source = period?.source;
      const rule = period?.index.get(s.code);
      if (s.reason) guidance = period?.rejections?.[s.reason];
      if (rule) {
        description = rule.description;
        requirements = rule.requirements;
        if (rule.frequency) {
          const first = auditDay(s.date, 1 - rule.frequency.days);
          const id = s.member + '/' + s.code;
          usage = at(id, auditDay(s.date, 1)) - at(id, first);
        }
        flags.push(
          ...reviewOntarioHistory(
            {
              ...rule,
              unitCents: s.outcome === 'shadow' ? undefined : rule.unitCents,
              requiresAny: rule.requiresAny ?? rule.review?.withAny,
            },
            { units: s.units, minutes: s.minutes, billed: b },
            fees,
            usage ?? 0,
            1 + (Date.parse(s.date) - Date.parse(historyFrom)) / 86400000,
          ),
        );
      } else if (periods.length) flags.push('unpriced');
      switch (s.outcome) {
        case 'shadow':
          summary.shadow++;
          break;
        case 'submitted':
          summary.pending += b;
          summary.submitted++;
          flags.push('submitted');
          break;
        case 'rejected': {
          summary.rejected += b;
          summary.denied++;
          summary.decided++;
          flags.push('rejected');
          const k = s.code + '/' + s.reason,
            r = patterns.get(k) ?? { code: s.code, reason: s.reason, count: 0, amount: 0 };
          r.count++;
          r.amount += b;
          patterns.set(k, r);
          break;
        }
        default:
          summary.decided++;
          if (b > p) {
            summary.short += b - p;
            flags.push('short');
          }
          if (p > b) {
            summary.excess += p - b;
            flags.push('excess');
          }
          if (s.remit) receipts.set(s.remit, (receipts.get(s.remit) ?? 0) + p);
          else if (p) {
            unlinked.push(s);
            if (files.deposits !== undefined) flags.push('unmatched');
          }
      }
    }
    if (flags.length)
      issues.push({
        key,
        day: s.date,
        label: s.model + ' · ' + (s.code || '—'),
        category: 'services',
        flags,
        billed: b,
        paid: p,
        service: s,
        history: history.get(key),
        requirements,
        guidance,
        description,
        source,
        usage,
      });
  }
  summary.visits = visits.size;
  summary.unlinked = unlinked.length;
  if (files.deposits !== undefined) {
    const booked = new Set<string>();
    for (const [idx, d] of deposits.entries()) {
      if (booked.has(d.remit)) throw new AuditInputError('deposits', idx + 2);
      booked.add(d.remit);
      const r = receipts.get(d.remit);
      if (r !== d.amount_cents) {
        summary.differences++;
        issues.push({
          key: d.remit,
          category: 'deposits',
          label: d.remit,
          day: '',
          flags: [r == null ? 'unmatched' : 'difference'],
          billed: r ?? 0,
          paid: d.amount_cents,
        });
      }
    }
    for (const [id, paid] of receipts)
      if (!booked.has(id)) {
        summary.differences++;
        issues.push({
          key: id,
          category: 'deposits',
          label: id,
          day: '',
          flags: ['unmatched'],
          billed: paid,
          paid: 0,
        });
      }
  }
  return {
    start,
    end,
    historyFrom,
    summary,
    issues,
    programs: [...rosterSummary.values()],
    patterns: [...patterns.values()].filter((p) => p.count > 1).sort((a, b) => b.count - a.count),
    checked: { rules: !!periods.length, roster: !!files.roster, bank: !!files.deposits },
  };
}
export type AuditResult = ReturnType<typeof auditHistory>;

export function auditExample(end: string): Required<AuditFiles> {
  const d = (n: number) => auditDay(end, -n);
  return {
    services: [
      auditHeaders.services,
      'V-0001,M-01AB,' + d(30) + ',FFS,1,1,X100A,1,25,4000,rejected,0,EX,',
      'V-0001,M-01AB,' + d(30) + ',FFS,1,2,X100A,1,25,4000,paid,4000,,R-0AA0',
      'V-0002,M-01AB,' + d(18) + ',FFS,1,1,X100A,1,10,4000,adjusted,3500,AD,R-0AA0',
      'V-0002,M-01AB,' + d(18) + ',FFS,2,1,X101A,1,,1200,rejected,0,EX,',
      'V-0003,M-02AB,' + d(7) + ',FFS,1,1,X101A,1,,1200,rejected,0,EX,',
      'V-0004,M-03AB,' + d(6) + ',FFS,1,1,,0,,0,unbilled,0,,',
      'V-0005,M-04AB,' + d(4) + ',FHO,1,1,X102A,1,,0,shadow,0,,',
      'V-0006,M-05AB,' + d(2) + ',FFS,1,1,X100A,1,25,4000,submitted,0,,',
    ].join('\r\n'),
    deposits: auditHeaders.deposits + '\r\nR-0AA0,7400',
    roster: [
      auditHeaders.roster,
      'M-04AB,FHO,' + d(74) + ',,' + d(4).slice(0, 7) + ',capitation,3000,2800',
      'M-05AA,FHN,' + d(74) + ',,' + d(4).slice(0, 7) + ',incentive,500,500',
    ].join('\r\n'),
    rules: JSON.stringify(
      [
        {
          from: d(89),
          through: end,
          source: 'Synthetic clinic terms',
          codes: [
            { code: 'X100A', unitCents: 4000, minutesPerUnit: 20, frequency: { days: 30, maxUnits: 1 } },
            { code: 'X101A', unitCents: 1200, requiresAny: ['X100A'] },
            { code: 'X102A' },
          ],
        },
      ],
      null,
      2,
    ),
  };
}
// Numeric allowlist only. No user-entered string or case reference reaches the shared report.
export function auditCsv(result: AuditResult, example: boolean, reviewed: number) {
  const fields = [
    'visits',
    'lines',
    'unbilled',
    'submitted',
    'pending',
    'rejected',
    'short',
    'excess',
    'paid',
    'billed',
    'shadow',
    'decided',
    'denied',
    'differences',
    'expected',
    'programPaid',
    'rostered',
    'unlinked',
    'excluded',
    'replays',
  ] as const;
  const numbers = [...fields.map((k) => result.summary[k]), result.issues.length, reviewed];
  if (
    !date.safeParse(result.start).success ||
    !date.safeParse(result.end).success ||
    numbers.some((n) => !Number.isSafeInteger(n) || n < 0)
  )
    throw Error();
  return [
    [
      'dataset',
      'from',
      'through',
      'rules_checked',
      'deposits_checked',
      'roster_checked',
      ...fields.map((k) =>
        ['pending', 'rejected', 'short', 'excess', 'paid', 'billed', 'expected', 'programPaid'].includes(k)
          ? k + '_cents'
          : k,
      ),
      'items_for_review',
      'items_reviewed',
    ].join(','),
    [
      example ? 'synthetic' : 'import',
      result.start,
      result.end,
      +result.checked.rules,
      +result.checked.bank,
      +result.checked.roster,
      ...numbers,
    ].join(','),
    '',
  ].join('\r\n');
}
export function inquiryDraft(item: AuditIssue, verifiedSource: string, rationale: string) {
  if (
    !item.service ||
    !item.history ||
    !item.flags.some((f) => f === 'rejected' || f === 'short') ||
    !verifiedSource.trim() ||
    !rationale.trim()
  )
    throw Error();
  const s = item.service;
  return [
    'CONFIDENTIAL · DRAFT FOR CLINICIAN REVIEW',
    'Payment inquiry · ' + item.key,
    'Service date ' + item.day,
    'Service ' + s.code + ' × ' + s.units,
    'Claimed CAD cents ' + s.billed_cents,
    'Latest payment CAD cents ' + s.paid_cents,
    'Report reason ' + s.reason,
    'Service history, newest first',
    ...item.history.map((r) =>
      [r.revision, r.code, r.outcome, r.billed_cents, r.paid_cents, r.reason].join(' • '),
    ),
    'Verified supporting reference',
    verifiedSource.trim(),
    'Reason for requesting review',
    rationale.trim(),
    'Please verify this service against the applicable fee schedule and explain the reported decision.',
    'Check identifiers, documentation and submission rules in the authorized billing system before sending.',
  ].join('\r\n');
}

// Peer files contain rounded percentages only. Cells with fewer than five
// observations on either side are suppressed before export.
const peerKey = z.string().regex(/^B-[A-F0-9]{6,8}$/);
const rate = (n: number, total: number) =>
  total >= 30 && n >= 5 && total - n >= 5 ? Math.round((1000 * n) / total) / 10 : null;
const measure = z.number().min(0).max(100).nullable();
const peerRow = z
  .object({
    format: z.literal('clinic-rates-1'),
    clinic: peerKey,
    from: date,
    through: date,
    denied: measure,
    unbilled: measure,
  })
  .strict();
export function clinicRates(r: AuditResult) {
  return {
    denied: rate(r.summary.denied, r.summary.decided),
    unbilled: rate(r.summary.unbilled, r.summary.visits),
  };
}
export function peerFile(r: AuditResult, clinic: string) {
  const scores = clinicRates(r);
  if (scores.denied === null && scores.unbilled === null) throw Error();
  return JSON.stringify(
    peerRow.parse({ format: 'clinic-rates-1', clinic, from: r.start, through: r.end, ...scores }),
  );
}
export function compareClinics(r: AuditResult, clinic: string, files: string[]) {
  if (files.length < 5 || files.length > 100) throw Error();
  const seen = new Set([peerKey.parse(clinic)]);
  const peers = files.map((f) => {
    if (f.length > 512) throw Error();
    const row = peerRow.parse(JSON.parse(f));
    if (row.from !== r.start || row.through !== r.end || seen.has(row.clinic)) throw Error();
    seen.add(row.clinic);
    return row;
  });
  function median(key: 'denied' | 'unbilled') {
    const scores = peers
      .map((r) => r[key])
      .filter((n) => n !== null)
      .sort((a, b) => a - b);
    if (scores.length < 5) return null;
    const center = scores.length / 2;
    return { median: (scores[Math.floor(center)] + scores[Math.ceil(center) - 1]) / 2, count: scores.length };
  }
  return { denied: median('denied'), unbilled: median('unbilled') };
}
