export const paymentColumns = [
  'batch',
  'claim',
  'line',
  'fee',
  'billed_cents',
  'outcome',
  'paid_cents',
  'reason',
] as const;
export type PaymentColumn = (typeof paymentColumns)[number];
export type ColumnSelection = Record<PaymentColumn, string>;

// An operator must explicitly map an authorized partner's delimited export.
// No health-number matching, inferred prices or guessed proprietary record offsets.
export function readPartnerTable(text: string) {
  const rows = text
    .replace(/^\uFEFF/, '')
    .replace(/(?:\r?\n)+$/, '')
    .split(/\r?\n/);
  if (rows.length < 2 || rows.length > 9901) throw Error();
  const separator = rows[0].includes('\t') ? '\t' : ',';
  const parse = (line: string) =>
    line.split(separator).map((cell) => {
      const value = cell.trim().replace(/^"([^"]*)"$/, '$1');
      if (/["\r\n\0]/.test(value)) throw Error();
      return value;
    });
  const names = parse(rows.shift()!);
  if (
    names.length < 8 ||
    names.length > 64 ||
    names.some((n) => !n || n.length > 80) ||
    new Set(names).size !== names.length
  )
    throw Error();
  const body = rows.map(parse);
  if (body.some((c) => c.length !== names.length)) throw Error();
  return { names, body };
}
export function mapPartnerTable(
  table: ReturnType<typeof readPartnerTable>,
  columns: ColumnSelection,
  unit: 'cad' | 'cents',
  revised: boolean,
) {
  const positions = paymentColumns.map((k) => table.names.indexOf(columns[k]));
  if (positions.includes(-1) || new Set(positions).size !== positions.length) throw Error();
  const cents = (v: string) => {
    if (unit === 'cents' && /^\d{1,6}$/.test(v)) return v;
    if (unit === 'cad' && /^\d{1,4}\.\d{2}$/.test(v)) return String(Number(v.replace('.', '')));
    throw Error();
  };
  const out = [paymentColumns.map((k) => (revised && k === 'batch' ? 'payment_version' : k)).join(',')];
  for (const cells of table.body) {
    const row = positions.map((i) => cells[i]);
    if (
      row.some((v) => /[,\r\n"]/.test(v)) ||
      !['paid', 'rejected', 'adjusted'].includes(row[5].toLowerCase())
    )
      throw Error();
    row[4] = cents(row[4]);
    row[5] = row[5].toLowerCase();
    row[6] = cents(row[6]);
    out.push(row.join(','));
  }
  return out.join('\r\n') + '\r\n';
}
