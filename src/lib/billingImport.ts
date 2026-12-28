import { auditHeaders, AuditInputError, latestServices, type Service, type AuditIssue } from './ontarioAudit';

const aliases = {
  visit: ['encounter', 'visitid', 'encounterid', 'claimid'],
  member: ['memberid', 'patienttoken', 'patientcode', 'membercode'],
  date: ['servicedate', 'dateofservice', 'dos'],
  model: ['billingmodel', 'paymentmodel'],
  line: ['linenumber', 'serviceline', 'lineid'],
  revision: ['version', 'attempt'],
  code: ['feecode', 'servicecode', 'procedurecode'],
  units: ['qty', 'quantity'],
  minutes: ['duration', 'durationminutes'],
  billed_cents: ['billed', 'amountbilled', 'billedamount', 'claimed', 'charge'],
  outcome: ['status', 'claimstatus'],
  paid_cents: ['paid', 'amountpaid', 'paidamount', 'payment'],
  reason: ['reasoncode', 'errorcode', 'rejectcode'],
  remit: ['remittance', 'remittanceid', 'remitid', 'ra'],
};
type Field = keyof typeof aliases;
export const columns = auditHeaders.services.split(',') as Field[];
export const optionalColumns = new Set<Field>(['reason', 'minutes', 'remit']);
export type Mapping = Record<Field, number>;
export type DateOrder = 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY';
const invalid = (row: number): never => {
  throw new AuditInputError('services', row);
};
const normalize = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');

// Sniff only the header. Never infer ambiguous date order or money units from data.
export function readExport(input: string) {
  if (!input || input.length > 8388608) invalid(1);
  const text = input
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n+$/, '');
  const head = text.split('\n', 1)[0].replace(/"(?:[^"]|"")*"/g, '');
  const candidates = [',', ';', '\t'].filter((d) => head.includes(d));
  if (candidates.length !== 1) invalid(1);
  const rows: string[][] = [];
  let row: string[] = [],
    value = '',
    quoted = false,
    closed = false,
    count = 0;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? '\n';
    if (quoted) {
      if (ch !== '"') value += ch;
      else if (text[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (ch === candidates[0] || ch === '\n') {
      if (row.length >= 128 || ++count > 2000000) invalid(rows.length + 1);
      row.push(value.trim());
      value = '';
      closed = false;
      if (ch === '\n') {
        if (rows.length > 50000 || (rows.length && row.length !== rows[0].length)) invalid(rows.length + 1);
        rows.push(row);
        row = [];
      }
    } else if (closed) invalid(rows.length + 1);
    else if (ch === '"') {
      if (value) invalid(rows.length + 1);
      quoted = true;
    } else value += ch;
    if (value.length > 8192) invalid(rows.length + 1);
  }
  if (quoted || rows.length < 2) invalid(rows.length + 1);
  const headers = rows.shift()!;
  const names = headers.map(normalize);
  if (
    headers.some((s) => !s || s.length > 100 || Array.from(s).some((ch) => ch.charCodeAt(0) < 32)) ||
    new Set(headers.map((h) => h.toLowerCase())).size !== headers.length
  )
    invalid(1);
  const mapping = {} as Mapping;
  for (const field of columns) {
    const hits = names.flatMap((v, i) => (v === normalize(field) || aliases[field].includes(v) ? [i] : []));
    mapping[field] = hits.length === 1 ? hits[0] : -1;
  }
  return { headers, rows, mapping };
}
function amount(raw: string, dollars: boolean, row: number) {
  if (!dollars) return raw;
  const match = /^\$?(0|[1-9]\d{0,6})(?:\.(\d{1,2}))?$/.exec(raw);
  if (!match) return invalid(row);
  return String(Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')));
}
const outcomes = new Map([
  ['denied', 'rejected'],
  ['pending', 'submitted'],
  ['partial', 'adjusted'],
  ['voided', 'void'],
]);
export function convertExport(
  data: ReturnType<typeof readExport>,
  mapping: Mapping,
  order: DateOrder,
  dollars: boolean,
) {
  const indices = columns.map((k) => mapping[k]).filter((i) => i !== -1);
  if (
    new Set(indices).size !== indices.length ||
    columns.some((k) =>
      mapping[k] === -1 ? !optionalColumns.has(k) : data.headers[mapping[k]] === undefined,
    )
  )
    invalid(1);
  const lines = data.rows.map((values, i) =>
    columns
      .map((field) => {
        const raw = values[mapping[field]] ?? '';
        if (/[,\r\n]/.test(raw)) return invalid(i + 2);
        if (field === 'billed_cents' || field === 'paid_cents') return amount(raw, dollars, i + 2);
        if (field === 'outcome') return outcomes.get(raw.toLowerCase()) ?? raw.toLowerCase();
        if (field === 'date' && order !== 'YYYY-MM-DD') {
          const parts = /^(\d\d?)\/(\d\d?)\/(20\d\d)$/.exec(raw);
          if (!parts) return invalid(i + 2);
          const [month, day] = order === 'MM/DD/YYYY' ? [parts[1], parts[2]] : [parts[2], parts[1]];
          return [parts[3], month.padStart(2, '0'), day.padStart(2, '0')].join('-');
        }
        return raw;
      })
      .join(','),
  );
  const csv = [auditHeaders.services, ...lines].join('\n');
  latestServices(csv);
  return csv;
}

export type ServiceReference = Pick<
  Service,
  | 'visit'
  | 'line'
  | 'model'
  | 'member'
  | 'date'
  | 'code'
  | 'units'
  | 'billed_cents'
  | 'revision'
  | 'paid_cents'
>;
export function comparePayment(base: ServiceReference, latest: Map<string, Service>) {
  const next = latest.get(base.visit + '/' + base.line);
  if (!next) return { state: 'absent' } as const;
  if (
    next.member !== base.member ||
    next.date !== base.date ||
    next.model !== base.model ||
    next.code !== base.code ||
    next.units !== base.units ||
    next.billed_cents !== base.billed_cents
  )
    return { state: 'conflict' } as const;
  if (next.revision <= base.revision) return { state: 'older' } as const;
  if (
    !['paid', 'adjusted', 'void', 'rejected'].includes(next.outcome) ||
    (['paid', 'adjusted'].includes(next.outcome) && !next.remit)
  )
    return { state: 'pending' } as const;
  const change = Math.min(next.paid_cents, base.billed_cents) - Math.min(base.paid_cents, base.billed_cents);
  return { state: 'matched', next, change } as const;
}
export const dollars = (c: number) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(c / 100);
export function shortPayments(issues: AuditIssue[]) {
  return issues.flatMap((i) =>
    i.service && (i.flags.includes('short') || i.flags.includes('rejected')) ? [i.service] : [],
  );
}
