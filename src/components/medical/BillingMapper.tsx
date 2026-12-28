import { useRef, useState } from 'react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import {
  columns,
  convertExport,
  readExport,
  optionalColumns,
  type DateOrder,
  type Mapping,
  comparePayment,
  dollars,
  shortPayments,
} from '@/lib/billingImport';
import { AuditInputError, latestServices, type Service, type AuditIssue } from '@/lib/ontarioAudit';

export function BillingMapper({
  apply,
  invalidate,
}: {
  apply: (csv: string) => void;
  invalidate: () => void;
}) {
  const ui = useUiTranslation();
  const serial = useRef(0);
  const [data, setData] = useState<ReturnType<typeof readExport>>();
  const [fields, setFields] = useState<Mapping>();
  const [order, setOrder] = useState<DateOrder>('YYYY-MM-DD');
  const [unit, setUnit] = useState('');
  const [error, setError] = useState('');
  const message = (e: unknown) =>
    setError(
      ui('Check the file format and date range.') + (e instanceof AuditInputError ? ' · ' + e.row : ''),
    );
  async function choose(f?: File) {
    invalidate();
    const n = ++serial.current;
    setError('');
    setData(undefined);
    setFields(undefined);
    setUnit('');
    setOrder('YYYY-MM-DD');
    if (!f) return;
    try {
      if (f.size > 8388608) throw new AuditInputError('services', 1);
      const source = readExport(await f.text());
      if (n === serial.current) {
        setData(source);
        setFields(source.mapping);
      }
    } catch (e) {
      if (n === serial.current) message(e);
    }
  }
  return (
    <details>
      <summary>{ui('Map a clinic export')}</summary>
      <p>
        {ui('Use coded records only. Files and review marks stay in this browser until cleared or closed.')}
      </p>
      <label>
        {ui('CSV / TSV')}
        <input type="file" accept=".csv,.tsv,.txt" onChange={(e) => choose(e.target.files?.[0])} />
      </label>
      {data && fields && (
        <>
          <p>
            {ui('Check the columns, date order and money units. Unmapped columns are ignored.')} ·{' '}
            {data.rows.length}
          </p>
          <div className="ha-grid">
            <label>
              {ui('Date')}
              <select
                value={order}
                onChange={(e) => {
                  invalidate();
                  setOrder(e.target.value as DateOrder);
                }}
              >
                {['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY'].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <label>
              {ui('Amounts')}
              <select
                value={unit}
                onChange={(e) => {
                  invalidate();
                  setUnit(e.target.value);
                }}
              >
                <option value="">—</option>
                <option value="cents">¢ (1234)</option>
                <option value="cad">{ui('CAD (12.34)')}</option>
              </select>
            </label>
            {columns.map((k) => (
              <label key={k}>
                {k}
                {optionalColumns.has(k) ? '' : ' *'}
                <select
                  value={fields[k]}
                  onChange={(e) => {
                    invalidate();
                    setFields({ ...fields, [k]: Number(e.target.value) });
                  }}
                >
                  <option value={-1}>—</option>
                  {data.headers.map((v, i) => (
                    <option value={i} key={i}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <button
            type="button"
            disabled={!unit}
            onClick={() => {
              try {
                apply(convertExport(data, fields, order, unit === 'cad'));
                setError('');
              } catch (e) {
                message(e);
              }
            }}
          >
            {ui('Use mapped services')}
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
export function PaymentFile({ onLoad }: { onLoad: (rows: Map<string, Service> | null) => void }) {
  const ui = useUiTranslation(),
    serial = useRef(0);
  const [error, fail] = useState('');
  const [mapped, setMapped] = useState(false);
  const [inputKey, resetInput] = useState(0);
  async function file(f?: File) {
    const n = ++serial.current;
    onLoad(null);
    fail('');
    setMapped(false);
    if (!f) return;
    try {
      if (f.size > 8388608) throw new AuditInputError('services', 1);
      const rows = latestServices(await f.text());
      if (n === serial.current) onLoad(rows);
    } catch (e) {
      if (n === serial.current)
        fail(
          ui('Check the file format and date range.') + (e instanceof AuditInputError ? ' · ' + e.row : ''),
        );
    }
  }
  return (
    <>
      <label>
        {ui('Later service export')}
        <input type="file" key={inputKey} accept=".csv" onChange={(e) => file(e.target.files?.[0])} />
      </label>
      <BillingMapper
        invalidate={() => {
          serial.current++;
          setMapped(false);
          onLoad(null);
          fail('');
          resetInput((n) => n + 1);
        }}
        apply={(csv) => {
          serial.current++;
          fail('');
          setMapped(true);
          resetInput((n) => n + 1);
          onLoad(latestServices(csv));
        }}
      />
      {mapped && <p role="status">{ui('Mapped services loaded')}</p>}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
export function PaymentState({ comparison: c }: { comparison: ReturnType<typeof comparePayment> }) {
  const ui = useUiTranslation();
  if (c.state === 'matched')
    return (
      <strong>
        {ui('Version')} {c.next.revision} · {c.next.outcome} {c.next.remit} · {dollars(c.next.paid_cents)} (Δ{' '}
        {dollars(c.change)})
      </strong>
    );
  return (
    <span>
      {
        {
          absent: ui('No matching items'),
          conflict: ui('Service mismatch'),
          older: ui('No newer version'),
          pending: ui('Remittance pending'),
        }[c.state]
      }
    </span>
  );
}
export function CompareExport({ issues }: { issues: AuditIssue[] }) {
  const ui = useUiTranslation();
  const [rows, setRows] = useState<Map<string, Service> | null>(null);
  const [page, setPage] = useState(0);
  const lines = shortPayments(issues);
  if (!lines.length) return null;
  const comparisons = rows ? lines.map((s) => ({ s, c: comparePayment(s, rows) })) : [];
  const matched = comparisons.filter((x) => x.c.state === 'matched');
  const total = matched.reduce((sum, { c }) => sum + (c.change ?? 0), 0);
  return (
    <details>
      <summary>
        {ui('Compare remittances')} · {lines.length}
      </summary>
      <p>
        {ui(
          'Only newer matching lines count. Changes are capped at the billed amount. Check deposits separately.',
        )}
      </p>
      <PaymentFile
        onLoad={(r) => {
          setRows(r);
          setPage(0);
        }}
      />
      {rows && (
        <>
          <p role="status">
            {ui('Matched')} {matched.length} / {lines.length} · Δ {dollars(total)}
          </p>
          {comparisons.slice(page, page + 15).map(({ s, c }) => (
            <p key={s.visit + '/' + s.line}>
              {s.visit}/{s.line} · {s.code} · {dollars(s.paid_cents)} → <PaymentState comparison={c} />
            </p>
          ))}
          {lines.length > 15 && (
            <div className="ha-row">
              <button type="button" disabled={!page} onClick={() => setPage(page - 15)}>
                {ui('Previous')}
              </button>
              <button type="button" disabled={page + 15 >= lines.length} onClick={() => setPage(page + 15)}>
                {ui('Next')}
              </button>
            </div>
          )}
        </>
      )}
    </details>
  );
}
