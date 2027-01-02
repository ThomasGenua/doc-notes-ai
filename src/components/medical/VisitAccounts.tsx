import { WeeklyRecovery } from './WeeklyRecovery';
import { VisitChecks } from './VisitChecks';
import { FirstReportReview, ReportFilterLabel, type ReportFilter } from './FirstReportReview';
import { DenialReview } from './DenialReview';
import { OhipFeeReview } from './OhipFeeReview';
import { OhipCorrections } from './OhipCorrections';
import { OhipPeriod } from './OhipPeriod';
import { OhipRecovery } from './OhipRecovery';
import { OhipLedger } from './OhipLedger';
import { OhipVisit } from './OhipVisit';
import { RecoveryReview, TomorrowReview } from './RecoveryReview';
import { lazy, Suspense, useRef, useState } from 'react';
import { Banknote, CheckCircle2, ChevronRight, Download, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkspaceRegion } from '@/hooks/useWorkspaceRegion';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { clinicToday, formatClinicTime } from '@/lib/clinicTime';
import type {
  AccountReview,
  ClinicBilling,
  VisitAccountKind,
  VisitAccountRow,
} from '@/lib/api/database.types';

const Audit = lazy(() => import('./HistoricalAudit').then((m) => ({ default: m.HistoricalAudit })));
const AuditRecovery = lazy(() => import('./AuditRecovery').then((m) => ({ default: m.AuditRecovery })));
function AuditPanel({ practiceId, staff }: { practiceId: string; staff: ClinicBilling['staff'] }) {
  const ui = useUiTranslation();
  const [open, show] = useState(false);
  return (
    <details
      className="rounded-lg border p-3"
      onToggle={(event) => {
        if (event.target === event.currentTarget) show(event.currentTarget.open);
      }}
    >
      <summary className="cursor-pointer font-semibold">{ui('90-day billing audit')}</summary>
      {open && (
        <Suspense fallback={<p role="status">{ui('Loading…')}</p>}>
          <Audit
            followUp={(issues) => (
              <AuditRecovery practiceId={practiceId} staff={staff ?? []} issues={issues} />
            )}
          />
        </Suspense>
      )}
    </details>
  );
}

const dollars = (n: number) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(n / 100);
const blank = { code: '', diagnosis: '', referring: '', model: 'fee', amount: 0, units: 1, description: '' };
const field = 'w-full rounded-md border bg-background p-2 text-sm';
type PartnerLine = Pick<typeof blank, 'code' | 'diagnosis' | 'units' | 'amount'>;
type Opening = { onOpenNote?: (id: string) => void; onOpenPatient?: (id: string) => void };
type History = {
  paymentLink?:string;
  packet: Record<string, unknown>;
  events: Array<{
    revision: number;
    stage: string;
    reference: string;
    paid_cents: number;
    service_lines: Array<{
      position: number;
      code: string;
      status: 'paid' | 'adjusted' | 'rejected';
      reason: string;
      paidCents: number;
    }> | null;
    reason: string;
    created_at: string;
  }>;
};

function savePacket(body: unknown, name: string) {
  const url = URL.createObjectURL(
    body instanceof Blob ? body : new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Prepare({ row, done, board }: { row: VisitAccountRow; done: () => void; board: ClinicBilling }) {
  const multi = board.claimProtocol === 'services-v2';
  const ui = useUiTranslation();
  const client = useWorkflowClient('billing-' + (row.noteId ?? row.appointmentId));
  const [kind, setKind] = useState<VisitAccountKind>(row.noteId ? 'claim' : 'eligibility');
  const [fields, setFields] = useState(blank);
  const [additional, setAdditional] = useState<PartnerLine[]>([]);
  const lines = [fields, ...additional];
  const empty = lines.findIndex((l) => !l.code && !l.amount && !l.diagnosis && l.units === 1);
  const selected = lines.map((l) => l.code.trim().toUpperCase()).filter(Boolean);
  const [preview, setPreview] = useState<AccountReview | null>(null);
  const [requestId, setRequestId] = useState('');
  const [evidence, setEvidence] = useState<string[]>([]);
  const [approval, setApproval] = useState(false);
  const reset = () => {
    setPreview(null);
    setEvidence([]);
    setApproval(false);
    client.setError('');
  };
  const subject = {
    id: row.noteId ?? row.appointmentId,
    kind,
    fields: additional.length ? { ...fields, additional } : fields,
  };
  function changeService(index: number, patch: Partial<PartnerLine>) {
    reset();
    setAdditional(additional.map((line, i) => (index === i ? { ...line, ...patch } : line)));
  }
  async function inspect() {
    reset();
    const result = await client.run<AccountReview>('visit-accounts/preview', subject);
    if (result) {
      setRequestId(crypto.randomUUID());
      setEvidence(result.checklist.map(() => ''));
      setPreview(result);
    }
  }
  async function save() {
    if (!preview || !approval) return;
    const result = await client.run('visit-accounts/prepare', {
      ...subject,
      requestId,
      evidence,
      approved: true,
      hash: preview.hash,
    });
    if (result) done();
  }
  return (
    <fieldset disabled={client.busy} className="space-y-3">
      {row.noteId && (
        <label className="block">
          {ui('Billing decision')}
          <select
            className={field}
            value={kind}
            onChange={(e) => {
              reset();
              setFields(blank);
              setAdditional([]);
              setKind(e.target.value as VisitAccountKind);
            }}
          >
            <option value="claim">{ui('Partner claim')}</option>
            <option value="invoice">{ui('Uninsured invoice')}</option>
            <option value="excluded">{ui('No claim required')}</option>
          </select>
        </label>
      )}
      <div className="grid gap-3 sm:grid-cols-2" onChange={reset}>
        {kind === 'claim' && (
          <>
            <label>
              {ui('Payment model')}
              <select
                className={field}
                disabled={additional.length > 0}
                value={fields.model}
                onChange={(e) => setFields({ ...fields, model: e.target.value })}
              >
                <option value="fee">{ui('Fee for service')}</option>
                <option value="FHO">{ui('Family Health Organization (FHO)')}</option>
                <option value="FHN">{ui('Family Health Network (FHN)')}</option>
                <option value="shadow">{ui('Shadow billing')}</option>
                <option value="incentive">{ui('Incentive')}</option>
              </select>
            </label>
            <label>
              {ui('Fee code')}
              <Input
                value={fields.code}
                maxLength={5}
                onChange={(e) => setFields({ ...fields, code: e.target.value })}
              />
            </label>
            <label>
              {ui('Diagnostic code')}
              <Input
                maxLength={4}
                value={fields.diagnosis}
                onChange={(e) => setFields({ ...fields, diagnosis: e.target.value })}
              />
            </label>
            <label>
              {ui('Referring provider number')}
              <Input
                maxLength={6}
                value={fields.referring}
                onChange={(e) => setFields({ ...fields, referring: e.target.value })}
              />
            </label>
            <label>
              {ui('Service count')}
              <Input
                type="number"
                min={1}
                max={99}
                value={fields.units}
                onChange={(e) => setFields({ ...fields, units: Number(e.target.value) })}
              />
            </label>
          </>
        )}
        {(kind === 'invoice' || kind === 'claim') && (
          <label>
            {ui('Total in CAD cents')}
            <Input
              type="number"
              min={0}
              max={999999}
              value={fields.amount}
              onChange={(e) => setFields({ ...fields, amount: Number(e.target.value) })}
            />
          </label>
        )}
        {(kind === 'invoice' || kind === 'excluded') && (
          <label>
            {ui('Service or reason')}
            <Input
              value={fields.description}
              maxLength={180}
              onChange={(e) => setFields({ ...fields, description: e.target.value })}
            />
          </label>
        )}
      </div>
      {kind === 'invoice' && (
        <Button
          type="button"
          variant="outline"
          disabled={
            !fields.description.trim() ||
            !Number.isInteger(fields.amount) ||
            fields.amount < 1 ||
            fields.amount > 999999
          }
          onClick={() =>
            savePacket(
              new Blob(
                [
                  [
                    ui('Estimate only · no payment due'),
                    board.practice,
                    row.day,
                    fields.description,
                    dollars(fields.amount),
                  ].join('\r\n'),
                ],
                { type: 'text/plain;charset=utf-8' },
              ),
              'estimate.txt',
            )
          }
        >
          {ui('Download estimate')}
        </Button>
      )}
      {kind === 'claim' && fields.model === 'fee' && (
        <DenialReview history={board.denials} codes={multi ? selected : [fields.code]} />
      )}
      {multi && kind === 'claim' && fields.model === 'fee' && (
        <div className="space-y-3">
          {row.noteId &&
            !row.accountId &&
            (empty >= 0 || lines.length < 20) &&
            board.feeBook.periods.some((p) => p.from <= row.day && row.day <= p.through) &&
            selected.every((code) => /^[A-Z]\d{3}[A-Z]$/.test(code)) && (
              <OhipFeeReview
                key={JSON.stringify(lines)}
                noteId={row.noteId}
                stamp={null}
                selected={selected}
                add={(code, rate) => {
                  reset();
                  const item = { code, units: 1, diagnosis: '', amount: rate ?? 0 };
                  if (empty === 0) setFields({ ...fields, ...item });
                  else if (empty > 0) changeService(empty - 1, item);
                  else setAdditional([...additional, item]);
                }}
              />
            )}
          {additional.map((line, index) => (
            <fieldset key={index} className="grid gap-2 rounded-md border p-3 sm:grid-cols-2">
              <legend className="px-1 font-medium">
                {ui('Service')} {index + 2}
              </legend>
              <label>
                {ui('Fee code')}
                <Input
                  value={line.code}
                  maxLength={5}
                  onChange={(e) => changeService(index, { code: e.target.value })}
                />
              </label>
              <label>
                {ui('Diagnostic code')}
                <Input
                  value={line.diagnosis}
                  maxLength={4}
                  onChange={(e) => changeService(index, { diagnosis: e.target.value })}
                />
              </label>
              <label>
                {ui('Service count')}
                <Input
                  type="number"
                  value={line.units}
                  min={1}
                  max={99}
                  onChange={(e) => changeService(index, { units: Number(e.target.value) })}
                />
              </label>
              <label>
                {ui('Total in CAD cents')}
                <Input
                  type="number"
                  value={line.amount}
                  min={1}
                  max={999999}
                  onChange={(e) => changeService(index, { amount: Number(e.target.value) })}
                />
              </label>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  reset();
                  setAdditional(additional.filter((_, i) => i !== index));
                }}
              >
                {ui('Remove')}
              </Button>
            </fieldset>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="sm"
              variant="outline"
              disabled={additional.length >= 19}
              onClick={() => {
                reset();
                setAdditional([...additional, { code: '', diagnosis: '', units: 1, amount: 0 }]);
              }}
            >
              {ui('Add service')}
            </Button>
            <strong>
              {ui('Total')} · {dollars(additional.reduce((sum, l) => sum + l.amount, fields.amount))}
            </strong>
          </div>
        </div>
      )}
      <Button size="sm" variant="outline" onClick={inspect}>
        {kind === 'eligibility' ? ui('Review eligibility request') : ui('Review billing details')}
      </Button>
      {preview && (
        <div className="space-y-3">
          <p className="font-semibold">
            {preview.patient} · {preview.dob} · {preview.day}
          </p>
          {preview.prior && <p>{preview.prior}</p>}
          <pre className="whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-xs" translate="no">
            {JSON.stringify(preview.packet, null, 2)}
          </pre>
          {preview.issues.map((v) => (
            <p role="alert" key={v} className="text-destructive" lang="en">
              {v}
            </p>
          ))}
          {preview.ruleSource && <p className="text-xs text-muted-foreground">{preview.ruleSource}</p>}
          {preview.note && (
            <details>
              <summary>{ui('Signed note and addenda')}</summary>
              <div className="whitespace-pre-wrap">{preview.note}</div>
            </details>
          )}
          {preview.checklist.map((requirement, i) => (
            <label className="block" key={i}>
              {requirement}
              <textarea
                className={field}
                maxLength={1200}
                placeholder={ui('Exact supporting passage')}
                value={evidence[i]}
                onChange={(e) => {
                  setApproval(false);
                  setEvidence(evidence.map((v, j) => (i === j ? e.target.value : v)));
                }}
              />
            </label>
          ))}
          {!preview.issues.length && (
            <>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={approval} onChange={(e) => setApproval(e.target.checked)} />
                {ui('I checked this patient, service and billing decision.')}
              </label>
              <Button
                disabled={!approval || evidence.some((e) => !e.trim() || !preview.note?.includes(e.trim()))}
                onClick={save}
              >
                {ui('Save decision for this visit')}
              </Button>
            </>
          )}
        </div>
      )}
      {client.error && <p role="alert">{client.error}</p>}
    </fieldset>
  );
}

function Existing({ row, board, done }: { row: VisitAccountRow; board: ClinicBilling; done: () => void }) {
  const ui = useUiTranslation();
  const client = useWorkflowClient('account-' + row.accountId);
  const [history, setHistory] = useState<History | null>(null);
  const [reference, setReference] = useState('');
  const [amount, setAmount] = useState('');
  const [receipt, setReceipt] = useState('');
  const [approved, setApproved] = useState(false);
  const id = row.accountId;
  const invoice = row.kind === 'invoice';
  const resolved = ['paid', 'excluded', 'eligible', 'ineligible', 'rejected'].includes(row.stage ?? '');
  const load = async () => setHistory(await client.run<History>('visit-accounts/history', { id }));
  async function downloadInvoice(receipt=false) {
    const invoice = await client.run<History>('visit-accounts/invoice', { id });
    if (!invoice) return;
    const total = Number(invoice.packet.amount);
    const paid = invoice.events.at(-1)?.paid_cents ?? 0;
    const lines = [
      (receipt?ui('Payment receipt'):ui('Uninsured invoice')) + '  ' + id,
      String(invoice.packet.clinic),
      row.patient + '  ·  ' + invoice.packet.day,
      '',
      String(invoice.packet.description) + '  ' + dollars(total),
      '',
      ui('Payments recorded'),
      ...invoice.events.map(
        (e, i) =>
          e.created_at.slice(0, 10) +
          '  ' +
          e.reference +
          '  ' +
          dollars(e.paid_cents - (invoice.events[i - 1]?.paid_cents ?? 0)),
      ),
      '',
      ui('Amount paid') + '  ' + dollars(paid),
      ui('Balance due') + '  ' + dollars(total - paid),
      ...(!receipt&&invoice.paymentLink&&total>paid?[ui('Payment link'),invoice.paymentLink]:[]),
    ];
    savePacket(
      new Blob([lines.join('\r\n')], { type: 'text/plain;charset=utf-8' }),
      (receipt?'receipt-':'invoice-') + id + '.txt',
    );
  }
  const update = async (action: string, fields: Record<string, unknown>) => {
    if (await client.run('visit-accounts/' + action, { id, ...fields })) done();
  };
  return (
    <fieldset disabled={client.busy} className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={load}>
          {ui('Details and receipts')}
        </Button>
        <span className="text-xs text-muted-foreground">{row.reference}</span>
      </div>
      {history && (
        <>
          <div className="rounded bg-muted p-3">
            <p className="font-semibold">
              {board.practice} · {row.patient} · {row.day}
            </p>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4">
              {Object.entries(history.packet).map(([label, v]) => (
                <div key={label} className="contents">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="break-words">
                    {label === 'amount'
                      ? dollars(Number(v))
                      : typeof v === 'object'
                        ? JSON.stringify(v)
                        : String(v)}
                  </dd>
                </div>
              ))}
            </dl>
            {history.events.map((e) => (
              <div key={e.revision}>
                <p>
                  {e.created_at.slice(0, 10)} · {e.stage} · {e.reference} · {dollars(e.paid_cents)} ·{' '}
                  {e.reason}
                </p>
                {e.service_lines?.map((l) => (
                  <p key={l.position} className="ml-3 break-words text-sm">
                    {l.position} · {l.code} ·{' '}
                    {l.status === 'paid'
                      ? ui('Paid')
                      : l.status === 'adjusted'
                        ? ui('Adjusted')
                        : ui('Rejected')}{' '}
                    · {dollars(l.paidCents)} {l.reason}
                  </p>
                ))}
              </div>
            ))}
          </div>
          {invoice && (
            <>
              <Button variant="outline" size="sm" onClick={()=>downloadInvoice()}>
                <Download />
                {ui('Download invoice')}
              </Button>
              {row.paid>0&&<Button variant="outline" size="sm" onClick={()=>downloadInvoice(true)}>{ui('Payment receipt')}</Button>}
              {!resolved && (
                <div className="grid gap-2 sm:grid-cols-3">
                  <label>
                    {ui('Payment in cents')}
                    <Input
                      type="number"
                      min={1}
                      max={row.amount - row.paid}
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </label>
                  <label>
                    {ui('Payment reference')}
                    <Input value={reference} onChange={(e) => setReference(e.target.value)} />
                  </label>
                  <Button
                    className="self-end"
                    disabled={
                      !reference.trim() || Number(amount) <= 0 || Number(amount) > row.amount - row.paid
                    }
                    onClick={() =>
                      update('payment', { amount: Number(amount), revision: row.revision + 1, reference })
                    }
                  >
                    {ui('Record payment')}
                  </Button>
                </div>
              )}
            </>
          )}
          {row.kind === 'claim' && board.statusUpdates && row.revision > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => update('receipt-status', { confirmed: true, revision: row.revision })}
            >
              {ui('Check for a signed update without resending the claim')} · {board.partner}
            </Button>
          )}
          {!invoice && !resolved && (
            <div className="space-y-3">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} />
                {ui('I authorize release of the fields above to the billing partner.')} {board.partner}
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={!approved}
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    const packet = await client.run('visit-accounts/export', { id });
                    if (packet) savePacket(packet, 'billing-' + id + '.json');
                  }}
                >
                  {ui('Download billing request')}
                </Button>
                {board.direct && (
                  <Button disabled={!approved} size="sm" onClick={() => update('send', {})}>
                    {ui('Send or check receipt')} · {board.partner}
                  </Button>
                )}
              </div>
            </div>
          )}
          {!invoice && row.kind !== 'excluded' && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="grow">
                {ui('Signed partner receipt')}
                <Input value={receipt} onChange={(e) => setReceipt(e.target.value)} />
              </label>
              <Button
                variant="outline"
                disabled={!receipt.trim()}
                onClick={() => update('receipt', { signed: receipt.trim() })}
              >
                {ui('Verify receipt')}
              </Button>
            </div>
          )}
        </>
      )}
      {client.error && <p role="alert">{client.error}</p>}
    </fieldset>
  );
}

export function VisitAccounts({ onOpenPatient, onOpenNote }: Opening) {
  const ui = useUiTranslation();
  const region = useWorkspaceRegion();
  const client = useWorkflowClient('visit-accounts');
  const [range, setRange] = useState(() => {
    const day = clinicToday();
    const through = formatClinicTime(day, 'yyyy-MM-dd');
    return { from: through.slice(0, 8) + '01', through };
  });
  const [data, setData] = useState<ClinicBilling | null>(null);
  const [error, setError] = useState(false);
  const [active, setActive] = useState('');
  const [list, setList] = useState<string | ReportFilter>('action');
  const results = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  if (region.clinicalRegion !== 'CA' || region.province !== 'ON') return null;
  async function refresh(offset?: number, selected = range) {
    setActive('');
    const reconcile = offset == null ? undefined : { practiceId: data?.practiceId, offset };
    setError(false);
    setData(null);
    const result = await client.run<{ billing: ClinicBilling | null }>(
      'visit-accounts/board',
      reconcile ? { ...selected, reconcile } : selected,
    );
    if (result) {
      setData(result.billing);
      setError(!result.billing);
    }
  }
  function updateReminders(count: number) {
    setData((current) =>
      current && current.practiceId === data?.practiceId && current.paymentReminders !== count
        ? { ...current, paymentReminders: count }
        : current,
    );
  }
  const rows = data?.items ?? [];
  const open = rows.filter((r) => r.flag !== 'closed');
  const trackedReviews = rows.filter((r) => r.caseVersion);
  const deadlines = open
    .filter((r) => r.daysLeft != null && r.daysLeft <= 14)
    .sort((a, b) => a.daysLeft! - b.daysLeft!);
  const opportunities = rows
    .filter(
      (r) =>
        r.unbilled ||
        r.missingServices?.length ||
        ((r.shortCents || r.rejectedServices) && r.flag !== 'conflict' && !r.closedAt),
    )
    .sort(
      (a, b) =>
        (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || (b.shortCents ?? 0) - (a.shortCents ?? 0),
    );
  const filtered =
    typeof list !== 'string'
      ? rows.filter((r) => r.firstReport?.channel === list.channel && r.firstReport.status === list.status)
      : list === 'missed'
        ? opportunities
        : list === 'ohip'
          ? rows.filter((r) => r.localRevision)
          : list === 'tracked'
            ? trackedReviews
            : list === 'deadline'
              ? deadlines
              : list === 'action'
                ? open
                : list === 'precheck'
                  ? (data?.scheduled ?? [])
                  : rows;
  const term = query.trim().toLowerCase();
  const visible = term
    ? filtered.filter((r) =>
        [
          r.patient,
          r.day,
          r.local,
          r.stage,
          r.disposition,
          r.reference,
          ...(r.localItems ?? []).map((i) => i.feeCode),
          ...(r.missingServices ?? []).map((i) => i.code),
        ]
          .join(' ')
          .toLowerCase()
          .includes(term),
      )
    : filtered;
  const paid = rows.reduce((sum, r) => sum + r.paid, 0);
  const tracked = rows.filter((r) => r.kind === 'claim' && r.stage !== 'rejected' && r.model !== 'shadow');
  const outstanding = tracked.reduce((sum, r) => sum + Math.max(0, r.amount - r.paid), 0);
  const timed = rows.filter((r) => r.reviewMs != null);
  const review = timed.reduce((sum, r) => sum + (r.reviewMs ?? 0), 0);
  const flags = {
    missing: ui('Missing billing decision'),
    stalled: ui('Stalled'),
    conflict: ui('Check duplicate claims'),
    documentation: ui('Finish documentation'),
    difference: ui('Payment difference'),
    amended: ui('Amended note'),
    rejected: ui('Rejected'),
    pending: ui('Pending'),
    closed: ui('Closed'),
  };
  return (
    <details className="rounded-xl border bg-card p-4 text-sm">
      <summary className="cursor-pointer font-semibold">
        <Banknote className="mr-2 inline size-5 text-primary" />
        {ui('Visit billing and reconciliation')}
      </summary>
      <WeeklyRecovery onWeek={(from, through) => {
        const next = { from, through };
        setRange(next);
        setList('action');
        setQuery('');
        void refresh(undefined, next);
      }}/>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        {(['from', 'through'] as const).map((k) => (
          <label key={k}>
            {k === 'from' ? ui('From') : ui('Through')}
            <Input
              type="date"
              value={range[k]}
              disabled={client.busy}
              onChange={(e) => {
                setRange({ ...range, [k]: e.target.value });
                if (typeof list !== 'string') setList('action');
                setData(null);
                setActive('');
              }}
            />
          </label>
        ))}
        <Button
          variant="outline"
          disabled={client.busy || !range.from || !range.through || range.through < range.from}
          onClick={() => void refresh()}
        >
          <RefreshCw className="size-4" />
          {ui('Review visits')}
        </Button>
      </div>
      {client.error && <p role="alert">{client.error}</p>}
      <TomorrowReview />
      {error && <p>{ui('An Ontario practice is required.')}</p>}
      {data && (
        <div className="mt-4 space-y-4">
          <p>
            {data.practice} {data.partner && ' · ' + data.partner}
          </p>
          {data.more && <p role="alert">{ui('Partial list. Narrow the date range.')}</p>}
          <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {[
              [ui('Needs attention'), open.length],
              [ui('Partner balance'), dollars(outstanding)],
              [ui('Payments recorded'), dollars(paid)],
              [
                ui('Note review time'),
                timed.length
                  ? ui('{count} minutes', { count: Math.round(review / 60000) }) +
                    ' · ' +
                    timed.length +
                    ' ' +
                    ui('Notes')
                  : '—',
              ],
            ].map(([label, value]) => (
              <div className="rounded-lg border p-3" key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-lg font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-muted-foreground">
            {ui('Receipts above the initial paid balance on tracked claims')} ·{' '}
            <strong className="text-foreground">
              {dollars(trackedReviews.reduce((sum, r) => sum + (r.recovered ?? 0), 0))}
            </strong>
          </p>
          <FirstReportReview
            board={data}
            range={range}
            onFilter={(filter) => {
              setActive('');
              setQuery('');
              setList(filter);
              results.current?.focus();
            }}
          />
          <VisitChecks
            board={data}
            flags={flags}
            dollars={dollars}
            check={(offset) => void refresh(offset)}
            open={(note) => {
              setActive(note);
              setList('all');
              setQuery('');
              requestAnimationFrame(() => document.getElementById('billing-visit-' + note)?.focus());
            }}
          />
          <DenialReview history={data.denials} />
          {data.practiceId && (
            <AuditPanel key={'audit-' + data.practiceId} practiceId={data.practiceId} staff={data.staff} />
          )}
          {data.practiceId && (
            <OhipRecovery
              key={data.practiceId}
              practiceId={data.practiceId}
              done={refresh}
              onReminders={updateReminders}
            />
          )}
          {data.practiceId && (
            <OhipCorrections
              key={'cases' + data.practiceId}
              practiceId={data.practiceId}
              denials={data.denials}
              done={refresh}
            />
          )}
          {data.practiceId && <OhipPeriod key={'period' + data.practiceId} practiceId={data.practiceId} />}
          <OhipLedger board={data} done={refresh} onReminders={updateReminders} />
          <div ref={results} tabIndex={-1} className="flex scroll-mt-20 flex-wrap gap-2">
            {typeof list !== 'string' && (
              <p className="w-full font-semibold" role="status">
                <ReportFilterLabel filter={list} /> ({filtered.length})
              </p>
            )}
            {[
              ['missed', ui('Potential missed billing') + ' (' + opportunities.length + ')'],
              ['ohip', ui('OHIP claims')],
              ['deadline', ui('Overdue or due in 14 days') + ' (' + deadlines.length + ')'],
              ['tracked', ui('Recovery reviews') + ' (' + trackedReviews.length + ')'],
              ['action', ui('Needs attention')],
              ['all', ui('All visits')],
              ['precheck', ui('Health card checks')],
            ].map(([k, v]) => (
              <Button
                size="sm"
                key={k}
                variant={k === list ? 'default' : 'outline'}
                onClick={() => {
                  setActive('');
                  setList(k);
                }}
              >
                {v}
              </Button>
            ))}
          </div>
          {list === 'missed' && (
            <div className="space-y-1 rounded-lg border bg-muted/40 p-3 text-sm">
              <div className="flex flex-wrap gap-x-5 gap-y-1 font-medium">
                <span>
                  {ui('Unbilled visits')} · {visible.filter((r) => r.unbilled).length}
                </span>
                <span>
                  {ui('Review fee opportunities')} ·{' '}
                  {visible.reduce((n, r) => n + (r.missingServices?.length ?? 0), 0)}
                </span>
                <span>
                  {ui('Service shortfalls')} · {dollars(visible.reduce((n, r) => n + (r.shortCents ?? 0), 0))}
                </span>
              </div>
              <p className="text-muted-foreground">
                {ui(
                  'Shortfalls compare accepted services with payments. Review adjustments before following up.',
                )}
              </p>
            </div>
          )}
          <label className="block text-muted-foreground">
            {ui('Find a visit by patient, date, fee or status')}
            <Input
              type="search"
              autoComplete="off"
              value={query}
              onChange={(e) => {
                setActive('');
                setQuery(e.target.value);
              }}
            />
          </label>
          {visible.length === 0 && <p>{ui('No matching visits')}</p>}
          <div className="divide-y">
            {visible.map((row) => {
              const key = row.noteId ?? row.appointmentId!;
              return (
                <div key={key} className="py-2">
                  <button
                    type="button"
                    id={'billing-visit-' + key}
                    aria-expanded={active === key}
                    className="flex w-full flex-wrap items-center gap-2 py-2 text-left"
                    onClick={() => setActive(key === active ? '' : key)}
                  >
                    <span className="font-medium">{row.patient}</span>
                    <span className="text-muted-foreground">{row.day}</span>
                    {row.flag === 'closed' && <CheckCircle2 className="size-4 text-primary" />}
                    <span className="ml-auto">
                      {row.flag ? flags[row.flag] : ui('Eligibility')} · {row.stage ?? row.local ?? '—'}
                    </span>
                    {row.model && <span>{row.model}</span>}
                    {!!row.missingServices?.length && (
                      <span className="text-sm text-primary">
                        {row.local ? ui('Possible additional services') : ui('Review fee opportunities')} ·{' '}
                        {row.missingServices
                          .map((m) => m.code + (m.unitCents == null ? '' : ' (' + dollars(m.unitCents) + ')'))
                          .join(', ')}
                      </span>
                    )}
                    {!!row.shortCents && (
                      <span className="text-sm">
                        {ui('Service shortfalls')} · {dollars(row.shortCents)}
                      </span>
                    )}
                    {!!row.rejectedServices && (
                      <span className="text-sm">
                        {ui('Rejected')} · {row.rejectedServices}
                      </span>
                    )}
                    {row.due && (
                      <span className="text-xs font-medium">
                        {ui('Due')} {row.due}
                      </span>
                    )}
                    <ChevronRight className="size-4" />
                  </button>
                  {active === key && (
                    <div className="space-y-3 rounded-lg border p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {onOpenPatient && (
                          <Button variant="outline" size="sm" onClick={() => onOpenPatient(row.patientId)}>
                            {ui('Open chart')}
                          </Button>
                        )}
                        {onOpenNote && row.noteId && (
                          <Button variant="outline" size="sm" onClick={() => onOpenNote(row.noteId!)}>
                            {ui('Open note')}
                          </Button>
                        )}
                        {(row.accountId || row.localRevision) && row.flag && (
                          <span>
                            {dollars(row.paid)} / {dollars(row.amount)}
                          </span>
                        )}
                      </div>
                      {row.ruleSource && <p className="text-xs">{row.ruleSource}</p>}
                      {(row.reason || row.disposition) && (
                        <p className="rounded-md bg-muted p-2">{row.reason ?? row.disposition}</p>
                      )}
                      {row.reportId && (
                        <p className="rounded-md bg-muted p-2">
                          {ui('Latest matched report')} ·{' '}
                          {row.reportAt && new Date(row.reportAt).toLocaleDateString()} ·{' '}
                          {dollars(Number(row.reportPaid))} / {dollars(Number(row.reportSubmitted))}
                        </p>
                      )}
                      {row.local && !row.localRevision && (
                        <p>{ui('Review the existing OHIP claim before creating another.')}</p>
                      )}
                      <RecoveryReview row={row} board={data} done={refresh} />
                      {row.accountId && <Existing row={row} board={data} done={refresh} />}
                      <OhipVisit
                        practiceId={data.practiceId}
                        denials={data.denials}
                        row={row}
                        done={refresh}
                        onHold={() =>
                          setData(
                            (board) =>
                              board && {
                                ...board,
                                items: board.items.map((item) =>
                                  item.noteId === row.noteId ? { ...item, local: 'draft' } : item,
                                ),
                              },
                          )
                        }
                      >
                        {!row.local &&
                          (!row.accountId || row.flag === 'rejected') &&
                          row.flag !== 'documentation' && <Prepare row={row} done={refresh} board={data} />}
                      </OhipVisit>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </details>
  );
}
