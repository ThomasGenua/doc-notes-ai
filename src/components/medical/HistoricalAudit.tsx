import { BillingMapper, CompareExport } from './BillingMapper';
import { useRef, useState, type ReactNode } from 'react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import {
  peerFile,
  compareClinics,
  clinicRates,
  auditCsv,
  auditExample,
  auditHeaders,
  auditHistory,
  AuditInputError,
  inquiryDraft,
  type AuditFile,
  type AuditFiles,
  type AuditFlag,
  type AuditIssue,
  type AuditResult,
} from '@/lib/ontarioAudit';
import './historicalAudit.css';

function save(file: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const cad = (c: number) =>
  new Intl.NumberFormat('en-CA', { currency: 'CAD', style: 'currency' }).format(c / 100);
const torontoToday = () =>
  new Intl.DateTimeFormat('sv-SE', {
    year: 'numeric',
    day: '2-digit',
    month: '2-digit',
    timeZone: 'America/Toronto',
  }).format(new Date());
const kinds: AuditFile[] = ['services', 'deposits', 'roster', 'rules'];

function CaseReview({ item, example }: { item: AuditIssue; example: boolean }) {
  const ui = useUiTranslation();
  const [reference, setReference] = useState(''),
    [reason, setReason] = useState('');
  const eligible = !!item.service && item.flags.some((v) => v === 'short' || v === 'rejected');
  return (
    <>
      {item.service && (
        <p>
          {item.service.member}{' '}
          {item.service.code && (
            <>
              · {item.service.code} × {item.service.units}
            </>
          )}{' '}
          {item.service.minutes != null && ui('{count} min', { count: item.service.minutes })} ·{' '}
          {item.service.reason}
        </p>
      )}
      {item.source && (
        <p>
          {ui('Source')} · {item.source} {item.usage != null && ' · ' + ui('Units') + ' ' + item.usage}
        </p>
      )}
      {item.description && <p>{item.description}</p>}
      {item.guidance && <p>{item.guidance}</p>}
      {item.requirements?.map((text, i) => (
        <p key={i}>• {text}</p>
      ))}
      {item.history?.map((s) => (
        <div key={s.revision}>
          {ui('Version')} {s.revision} · {s.outcome} · {s.code} · {cad(s.billed_cents)} → {cad(s.paid_cents)}{' '}
          · {s.reason}
        </div>
      ))}
      {eligible && (
        <div className="ha-form">
          <strong>{ui('Payment inquiry draft')}</strong>
          <p>
            {ui('Check the original record. Use references without patient identifiers. Nothing is sent.')}
          </p>
          <label>
            {ui('Supporting reference')}
            <input maxLength={150} value={reference} onChange={(e) => setReference(e.target.value)} />
          </label>
          <label>
            {ui('Reason for review')}
            <textarea maxLength={1200} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <button
            type="button"
            disabled={!reference.trim() || !reason.trim()}
            onClick={() =>
              save(
                'inquiry-draft.txt',
                (example ? 'SYNTHETIC\r\n' : '') + inquiryDraft(item, reference, reason),
              )
            }
          >
            {ui('Download confidential draft')}
          </button>
        </div>
      )}
    </>
  );
}
function Peers({ result }: { result: AuditResult }) {
  const ui = useUiTranslation();
  const [clinic, code] = useState(''),
    [allowed, permit] = useState(false),
    [error, fail] = useState(false);
  const [data, set] = useState<ReturnType<typeof compareClinics> | null>(null);
  const generation = useRef(0),
    scores = clinicRates(result),
    valid = allowed && /^B-[A-F0-9]{6,8}$/.test(clinic);
  function clear() {
    generation.current++;
    set(null);
    fail(false);
  }
  async function read(files: File[]) {
    clear();
    const current = generation.current;
    try {
      if (!valid || files.length < 5 || files.length > 100 || files.some((f) => f.size > 512)) throw Error();
      const comparisons = compareClinics(result, clinic, await Promise.all(files.map((f) => f.text())));
      if (generation.current === current) set(comparisons);
    } catch {
      if (generation.current === current) fail(true);
    }
  }
  return (
    <details>
      <summary>{ui('Compare clinics')}</summary>
      <p>{ui('Use five or more authorized clinic files for the same dates. Small groups are hidden.')}</p>
      <label>
        {ui('Clinic code')} · {ui('Example')} {'B-' + 'ABCDEF'}{' '}
        <input
          maxLength={10}
          value={clinic}
          onChange={(e) => {
            clear();
            code(e.target.value.toUpperCase());
          }}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={allowed}
          onChange={(e) => {
            clear();
            permit(e.target.checked);
          }}
        />{' '}
        {ui('I verified permission and one unique code per clinic.')}
      </label>
      <div className="ha-row">
        <button
          type="button"
          disabled={!valid || (scores.denied === null && scores.unbilled === null)}
          onClick={() => save('rates-' + clinic + '.json', peerFile(result, clinic))}
        >
          {ui('Download rates only')}
        </button>
        <label>
          {ui('Compare clinics')}
          <input
            type="file"
            accept=".json"
            multiple
            disabled={!valid}
            onChange={(e) => {
              void read(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
        </label>
      </div>
      {error && <p role="alert">{ui('Check dates, file format and clinic codes.')}</p>}
      {(['denied', 'unbilled'] as const).map((k) => (
        <p key={k}>
          <strong>{k === 'denied' ? ui('Rejected lines per decision') : ui('Unbilled visits')}</strong> ·{' '}
          {scores[k] != null ? scores[k] + '%' : '—'}
          {data && (
            <>
              {' '}
              · {ui('Median')} {data[k] ? data[k].median.toFixed(2) + '% (n = ' + data[k].count + ')' : '—'}
            </>
          )}
        </p>
      ))}
    </details>
  );
}
function Results({ result: r, example }: { result: AuditResult; example: boolean }) {
  const ui = useUiTranslation();
  const [filter, select] = useState<AuditFlag | ''>(''),
    [offset, page] = useState(0),
    [reviewed, mark] = useState(new Set<string>()),
    [openOnly, toggle] = useState(false);
  const flags: Record<AuditFlag, string> = {
    unbilled: ui('Unbilled visits'),
    submitted: ui('Awaiting payment'),
    short: ui('Underpayment'),
    excess: ui('Overpayment'),
    rejected: ui('Rejected'),
    duplicate: ui('Possible duplicate'),
    conflict: ui('Incompatible services'),
    frequency: ui('Frequency limit'),
    history: ui('Incomplete history'),
    units: ui('Unit limit'),
    duration: ui('Check documented time'),
    companion: ui('Missing companion service'),
    rate: ui('Check rate'),
    unpriced: ui('Missing fee rule'),
    outside: ui('Outside enrolment'),
    roster: ui('Verify roster'),
    program: ui('Statement difference'),
    unmatched: ui('Unmatched'),
    difference: ui('Deposit difference'),
  };
  const s = r.summary,
    counts = new Map<AuditFlag, number>();
  for (const item of r.issues) for (const f of item.flags) counts.set(f, (counts.get(f) ?? 0) + 1);
  const hits = r.issues.filter(
    (x) => (!filter || x.flags.includes(filter)) && (!openOnly || !reviewed.has(x.key)),
  );
  return (
    <div className="ha-result">
      <div className="ha-heading">
        <div>
          <strong>{example ? ui('Synthetic example') : ui('Imported records')}</strong>
          <p>
            {r.start} – {r.end} · {s.visits} {ui('Visits')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => save('billing-audit-' + r.end + '.csv', auditCsv(r, example, reviewed.size))}
        >
          {ui('Export summary CSV')}
        </button>
      </div>
      <dl className="ha-tiles">
        {[
          [ui('Payments recorded'), cad(s.paid)],
          [ui('Rejected'), cad(s.rejected)],
          [ui('Underpayment'), cad(s.short)],
          [ui('Awaiting payment'), cad(s.pending)],
          [ui('Overpayment'), cad(s.excess)],
          [ui('Unbilled visits'), s.unbilled],
          [ui('Shadow billing'), s.shadow],
          [ui('Deposit differences'), r.checked.bank ? s.differences : '—'],
        ].map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p>
        {ui(
          'These figures overlap. Verify each item before estimating recovery. Share only with authorized recipients.',
        )}
      </p>
      <p>
        {ui('Excluded rows')} · {s.excluded} · {ui('Exact repeats')} · {s.replays} ·{' '}
        {ui('Missing remittance key')} · {s.unlinked}
      </p>
      <div className="ha-row">
        {[
          [ui('Fee rules'), r.checked.rules],
          [ui('Deposits'), r.checked.bank],
          [ui('Roster'), r.checked.roster],
        ].map(([k, v]) => (
          <span key={String(k)}>
            {k} · {v ? '✓' : ui('Not checked')}
          </span>
        ))}
      </div>
      {!example && <Peers result={r} />}
      {!!r.programs.length && (
        <details>
          <summary>
            {ui('Other payment programs')} · {ui('Roster')} {s.rostered}
          </summary>
          {r.programs.map((p) => (
            <p key={p.model + p.program}>
              {p.model} · {p.program} ({p.entries}) · {ui('Expected')} {cad(p.expected)} → {ui('Paid')}{' '}
              {cad(p.paid)} · Δ {cad(p.paid - p.expected)}
            </p>
          ))}
        </details>
      )}
      {!!r.patterns.length && (
        <details>
          <summary>
            {ui('Recurring rejections')} · {r.patterns.length}
          </summary>
          {r.patterns.map((p) => (
            <p key={p.code + p.reason}>
              {p.code} · {p.reason} × {p.count} · {cad(p.amount)}
            </p>
          ))}
        </details>
      )}
      <div className="ha-heading">
        <strong>
          {ui('Reviewed')} · {reviewed.size} / {r.issues.length}
        </strong>
        <select
          aria-label={ui('Filter')}
          value={filter}
          onChange={(e) => {
            select(e.target.value as AuditFlag | '');
            page(0);
          }}
        >
          <option value="">{ui('All')}</option>
          {[...counts].map(([f, n]) => (
            <option key={f} value={f}>
              {flags[f]} · {n}
            </option>
          ))}
        </select>
        <label>
          <input
            type="checkbox"
            checked={openOnly}
            onChange={(e) => {
              toggle(e.target.checked);
              page(0);
            }}
          />{' '}
          {ui('Outstanding only')}
        </label>
      </div>
      {!hits.length && <p role="status">{ui('No matching items')}</p>}
      {hits.slice(offset, offset + 15).map((item) => (
        <details key={item.key}>
          <summary>
            <span>
              {item.day} · {item.key} · {item.label}
            </span>
            <strong className="ha-money">
              {cad(item.billed)} → {cad(item.paid)}
            </strong>
            <span className="ha-flags">
              {reviewed.has(item.key) ? '✓ ' : ''}
              {item.flags.map((f) => flags[f]).join(' · ')}
            </span>
          </summary>
          <CaseReview item={item} example={example} />
          <label>
            <input
              type="checkbox"
              checked={reviewed.has(item.key)}
              onChange={(e) => {
                const next = new Set(reviewed);
                if (e.target.checked) next.add(item.key);
                else next.delete(item.key);
                mark(next);
                if (openOnly && hits.length === offset + 1) page(Math.max(0, offset - 15));
              }}
            />{' '}
            {ui('Reviewed')}
          </label>
        </details>
      ))}
      {hits.length > 15 && (
        <div className="ha-row">
          <button type="button" disabled={!offset} onClick={() => page(offset - 15)}>
            {ui('Previous')}
          </button>
          <span>
            {offset + 1}–{Math.min(offset + 15, hits.length)} / {hits.length}
          </span>
          <button type="button" disabled={offset + 15 >= hits.length} onClick={() => page(offset + 15)}>
            {ui('Next')}
          </button>
        </div>
      )}
    </div>
  );
}
export function HistoricalAudit({ followUp }: { followUp?: (issues: AuditIssue[]) => ReactNode }) {
  const [mapped, setMapped] = useState(false);
  const [serviceKey, resetService] = useState(0);
  const ui = useUiTranslation();
  const [end, date] = useState(torontoToday),
    [coverage, setCoverage] = useState(''),
    [files, attach] = useState<Partial<Record<AuditFile, File>>>({});
  const [result, display] = useState<{ audit: AuditResult; example: boolean } | null>(null),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const [id, reset] = useState(0),
    generation = useRef(0);
  const labels = {
    services: ui('Service history'),
    deposits: ui('Deposits'),
    roster: ui('Roster'),
    rules: ui('Fee rules'),
    date: ui('Date'),
  };
  const valid = end && end <= torontoToday() && end >= '2000-04-01';
  const clear = () => {
    generation.current++;
    attach({});
    setMapped(false);
    setCoverage('');
    reset((n) => n + 1);
    display(null);
    fail('');
    wait(false);
  };
  async function load(example: boolean) {
    if (example) clear();
    const epoch = ++generation.current;
    display(null);
    fail('');
    wait(true);
    try {
      const data: AuditFiles = example ? auditExample(end) : {};
      if (!example)
        for (const k of kinds) {
          const f = files[k];
          if (!f) continue;
          if (f.size > 8 * 1024 * 1024) throw new AuditInputError(k, 1);
          data[k] = await f.text();
          if (epoch !== generation.current) return;
        }
      display({ audit: auditHistory(data, end, !example && coverage ? coverage : undefined), example });
    } catch (e) {
      if (epoch === generation.current)
        fail(
          ui('Check the file format and date range.') +
            (e instanceof AuditInputError ? ' ' + labels[e.file] + ' · ' + e.row : ''),
        );
    } finally {
      if (epoch === generation.current) wait(false);
    }
  }
  return (
    <section className="ha-panel">
      <div className="ha-heading">
        <h3>{ui('90-day billing audit')}</h3>
        <button type="button" onClick={clear}>
          {ui('Clear')}
        </button>
      </div>
      <p>
        {ui('Use coded records only. Files and review marks stay in this browser until cleared or closed.')}
      </p>
      <fieldset disabled={busy} key={id}>
        <div className="ha-row">
          <label>
            {ui('Through')}
            <input
              type="date"
              min="2000-04-01"
              max={torontoToday()}
              value={end}
              onChange={(e) => {
                date(e.target.value);
                display(null);
                fail('');
              }}
            />
          </label>
          <label>
            {ui('Earlier history from')}
            <input
              type="date"
              value={coverage}
              onChange={(e) => {
                setCoverage(e.target.value);
                display(null);
                fail('');
              }}
            />
          </label>
          <button type="button" disabled={!valid} onClick={() => load(true)}>
            {ui('Try synthetic data')}
          </button>
        </div>
        <details>
          <summary>{ui('Files and examples')}</summary>
          <p>
            {ui(
              'Download examples and keep their column names. Use stable codes and integer cents. The service file is required.',
            )}
          </p>
          {kinds.map((k) => (
            <div className="ha-form" key={k}>
              <button
                type="button"
                disabled={!valid}
                onClick={() => save(k + (k === 'rules' ? '.json' : '.csv'), auditExample(end)[k])}
              >
                {labels[k]} ↓
              </button>
              <code>
                {k === 'rules'
                  ? JSON.stringify([{ from: '…', through: '…', source: '…', codes: [] }])
                  : auditHeaders[k]}
              </code>
            </div>
          ))}
        </details>
        <div className="ha-grid">
          {kinds.map((k) => (
            <label key={k}>
              {labels[k]} {k === 'services' ? '*' : ''}
              <input
                key={k === 'services' ? serviceKey : k}
                type="file"
                accept={k === 'rules' ? '.json' : '.csv'}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (k === 'services') setMapped(false);
                  attach((f) => ({ ...f, [k]: file }));
                  display(null);
                  fail('');
                }}
              />
            </label>
          ))}
        </div>
        <BillingMapper
          invalidate={() => {
            setMapped(false);
            resetService((n) => n + 1);
            attach((f) => ({ ...f, services: undefined }));
            display(null);
            fail('');
          }}
          apply={(csv) => {
            setMapped(true);
            resetService((n) => n + 1);
            attach((f) => ({ ...f, services: new File([csv], 'services.csv', { type: 'text/csv' }) }));
            display(null);
            fail('');
          }}
        />
        {mapped && <p role="status">{ui('Mapped services loaded')}</p>}
        <button
          type="button"
          className="ha-primary"
          disabled={!valid || !files.services}
          onClick={() => load(false)}
        >
          {ui('Run local audit')}
        </button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">{ui('Loading…')}</p>}
      {result && <Results key={generation.current} result={result.audit} example={result.example} />}
      {result && !result.example && (
        <CompareExport key={'compare-' + generation.current} issues={result.audit.issues} />
      )}
      <div key={'recovery-' + id}>{followUp?.(result && !result.example ? result.audit.issues : [])}</div>
    </section>
  );
}
