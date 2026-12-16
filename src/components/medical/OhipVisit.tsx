import { useId, useState, type ReactNode } from 'react';
import { Plus, ReceiptText, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { formatCents } from '@/lib/ohip';
import { ontarioLineRate } from '@/lib/provinces';
import type {
  OntarioVisit,
  OntarioFields,
  OntarioItem,
  OntarioAdvice,
  VisitAccountRow,
} from '@/lib/api/database.types';

type Props = { noteId: string; visit: OntarioVisit; done: () => void };
const selectStyle = 'block h-10 w-full rounded-md border bg-background px-2';
type Preview = { issues: string[]; checklist: string[]; total: number; hash: string };

function Eligibility({
  visit,
  save,
}: {
  visit: OntarioVisit;
  save: (result: string, reference: string) => Promise<void>;
}) {
  const ui = useUiTranslation();
  const [result, setResult] = useState(''),
    [reference, setReference] = useState('');
  const [confirmed, confirm] = useState(false);
  const check = visit.eligibility;
  const labels = { eligible: ui('Eligible'), ineligible: ui('Ineligible'), recheck: ui('Recheck required') };
  return (
    <details className="rounded-md border p-3" open={!!check && check.result !== 'eligible'}>
      <summary className="cursor-pointer font-medium">
        {ui('Eligibility for service date')} · {check ? labels[check.result] : ui('No result recorded')}
      </summary>
      {check && (
        <p className="mt-2 break-words text-sm">
          {check.method === 'partner' ? ui('Partner') : ui('External check')} ·{' '}
          {new Date(check.recorded).toLocaleString()} · {check.reference}
        </p>
      )}
      <fieldset
        disabled={visit.restricted || visit.day > visit.today}
        className="mt-3 space-y-3"
        onChange={() => confirm(false)}
      >
        <div className="grid gap-2 sm:grid-cols-2">
          <label>
            {ui('External check')}
            <select className={selectStyle} value={result} onChange={(e) => setResult(e.target.value)}>
              <option value="">—</option>
              {Object.entries(labels).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            {ui('Confirmation reference')}
            <Input
              maxLength={64}
              autoComplete="off"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </label>
        </div>
        <p className="text-xs text-muted-foreground">
          {ui('Use a reference without patient or bank details.')}
        </p>
      </fieldset>
      <label className="mt-2 flex gap-2">
        <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
        {ui('I verified the result for this card and service date.')} {visit.day}
      </label>
      <Button
        className="mt-2"
        variant="outline"
        disabled={
          !confirmed ||
          !result ||
          visit.restricted ||
          visit.day > visit.today ||
          !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,63}$/.test(reference.trim())
        }
        onClick={() => save(result, reference)}
      >
        {ui('Record eligibility result')}
      </Button>
    </details>
  );
}

function ClaimEditor({ noteId, visit, done, update }: Props & { update: (v: OntarioVisit) => void }) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(noteId);
  const [fields, set] = useState(visit.fields);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmed, confirm] = useState(false),
    [discard, setDiscard] = useState(false);
  const [search, setSearch] = useState('');
  const list = useId();
  const fees = visit.schedule?.codes ?? [],
    diagnoses = visit.schedule?.diagnoses ?? [];
  const matching = (item: { code: string; description: string }) =>
    (item.code + ' ' + item.description).toLowerCase().includes(search.trim().toLowerCase());
  function edit(patch: Partial<OntarioFields>) {
    set({ ...fields, ...patch });
    setPreview(null);
    confirm(false);
    setDiscard(false);
    client.setError('');
  }
  function change(index: number, patch: Partial<OntarioItem>) {
    const items = fields.items.slice();
    const item = { ...items[index], ...patch };
    if (patch.feeCode !== undefined || patch.services !== undefined) {
      const total = ontarioLineRate(fees, item.feeCode, item.services);
      if (total != null) item.feeCents = total;
      else if (patch.feeCode !== undefined) item.feeCents = 0;
    }
    items[index] = item;
    edit({ items });
  }
  const source = { noteId, stamp: visit.stamp };
  async function review() {
    confirm(false);
    setDiscard(false);
    setPreview(await client.run<Preview>('ohip/preview', { ...source, fields }));
  }
  async function save(ready: boolean) {
    if (ready && (!preview || preview.issues.length || !confirmed)) return;
    if (await client.run('ohip/save', { ...source, fields, approval: ready ? preview?.hash : undefined }))
      done();
  }
  if (!visit.chartReady)
    return (
      <p role="alert" className="text-destructive">
        {ui('Check Ontario card and birth date.')}
      </p>
    );
  return (
    <fieldset className="min-w-0 space-y-3" disabled={client.busy}>
      <Eligibility
        key={visit.stamp}
        visit={visit}
        save={async (result, reference) => {
          const updated = await client.run<OntarioVisit>('ohip/eligibility', {
            ...source,
            result,
            reference,
            confirmed: true,
          });
          if (updated) {
            edit({});
            update(updated);
          }
        }}
      />
      {visit.correction && (
        <p className="rounded-md bg-muted p-2 font-medium">
          {ui('Correct rejected lines only')} · {visit.settled.join(', ')}
        </p>
      )}
      {visit.changed && <p role="alert">{ui('Chart or rates changed. Review again.')}</p>}
      {visit.restricted && <p role="alert">{ui('Review the chart consent directive before sharing.')}</p>}
      <details>
        <summary className="cursor-pointer font-medium">{ui('Signed note')}</summary>
        <div className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3">
          {visit.note}
        </div>
      </details>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label>
          {ui('Payee')}
          <select
            className={selectStyle}
            value={fields.payee}
            onChange={(e) => edit({ payee: e.target.value as OntarioFields['payee'] })}
          >
            <option value="P">P</option>
            <option value="S">S</option>
          </select>
        </label>
        <label>
          {ui('Referring provider number')}
          <Input
            inputMode="numeric"
            maxLength={6}
            value={fields.referringProviderNumber}
            onChange={(e) => edit({ referringProviderNumber: e.target.value.replace(/\D/g, '') })}
          />
        </label>
        <label>
          {ui('Facility number')}
          <Input
            maxLength={4}
            value={fields.facilityNumber}
            onChange={(e) => edit({ facilityNumber: e.target.value.toUpperCase() })}
          />
        </label>
        <label>
          {ui('Admission date')}
          <Input
            type="date"
            max={visit.day}
            value={fields.admissionDate ?? ''}
            onChange={(e) => edit({ admissionDate: e.target.value || null })}
          />
        </label>
        <label>
          {ui('Service location')}
          <Input
            maxLength={4}
            value={fields.serviceLocation}
            onChange={(e) => edit({ serviceLocation: e.target.value.toUpperCase() })}
          />
        </label>
      </div>
      {visit.schedule ? (
        <div className="space-y-2">
          <p className="text-muted-foreground">
            {visit.schedule.source} · {visit.schedule.from} – {visit.schedule.through}
          </p>
          <label>
            {ui('Search fees and diagnoses')}
            <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          {search && (
            <div className="max-h-36 overflow-auto rounded-md bg-muted p-2">
              {[...fees.filter(matching).slice(0, 10), ...diagnoses.filter(matching).slice(0, 10)].map(
                (f, i) => (
                  <p key={i}>
                    {f.code} · {f.description}
                  </p>
                ),
              )}
            </div>
          )}
          <datalist id={list + '-fee'}>
            {fees
              .filter(matching)
              .slice(0, 100)
              .map((f) => (
                <option key={f.code} value={f.code}>
                  {f.description}
                </option>
              ))}
          </datalist>
          <datalist id={list + '-dx'}>
            {diagnoses
              .filter(matching)
              .slice(0, 100)
              .map((f) => (
                <option key={f.code} value={f.code}>
                  {f.description}
                </option>
              ))}
          </datalist>
        </div>
      ) : (
        <p className="rounded-md bg-muted p-2">
          {visit.hasBook
            ? ui('The fee book does not cover the service date.')
            : ui('Manual rates. Verify codes, prices and filing dates.')}
        </p>
      )}
      {fields.items.map((item, index) => {
        const fee = fees.find((f) => f.code === item.feeCode);
        return (
          <fieldset key={index} className="min-w-0 space-y-2 rounded-lg border p-3">
            <legend className="px-1 font-medium">
              {ui('Service')} {index + 1} · {formatCents(item.feeCents)}
            </legend>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <label>
                {ui('Fee code')}
                <Input
                  maxLength={5}
                  value={item.feeCode}
                  list={list + '-fee'}
                  onChange={(e) => change(index, { feeCode: e.target.value.toUpperCase() })}
                />
              </label>
              <label>
                {ui('Diagnostic code')}
                <Input
                  maxLength={4}
                  value={item.diagnosticCode}
                  list={list + '-dx'}
                  onChange={(e) => change(index, { diagnosticCode: e.target.value.toUpperCase() })}
                />
              </label>
              <label>
                {ui('Service count')}
                <Input
                  type="number"
                  min={1}
                  max={99}
                  value={item.services || ''}
                  onChange={(e) => change(index, { services: Number(e.target.value) })}
                />
              </label>
              <label>
                {ui('Total in CAD cents')}
                <Input
                  type="number"
                  min={1}
                  max={999999}
                  value={item.feeCents || ''}
                  readOnly={fee?.unitCents != null}
                  onChange={(e) => change(index, { feeCents: Number(e.target.value) })}
                />
              </label>
            </div>
            {fee && (
              <p>
                {fee.description}{' '}
                {fee.unitCents != null && ' · ' + formatCents(fee.unitCents) + ' × ' + item.services}
              </p>
            )}
            {fee?.unitCents != null && fee.unitCents * item.services !== item.feeCents && (
              <Button variant="outline" size="sm" onClick={() => change(index, { services: item.services })}>
                {ui('Apply rate')} · {formatCents(fee.unitCents * item.services)}
              </Button>
            )}
            {fee?.requirements.map((r, k) => (
              <p className="text-muted-foreground" key={k}>
                {r}
              </p>
            ))}
            {fields.items.length > 1 && !visit.correction && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => edit({ items: fields.items.filter((_, i) => i !== index) })}
              >
                <Trash2 />
                {ui('Remove')}
              </Button>
            )}
          </fieldset>
        );
      })}
      <div className="flex flex-wrap items-center gap-2">
        {!visit.correction && (
          <Button
            size="sm"
            variant="outline"
            disabled={fields.items.length >= 99}
            onClick={() =>
              edit({
                items: [...fields.items, { feeCode: '', services: 1, feeCents: 0, diagnosticCode: '' }],
              })
            }
          >
            <Plus />
            {ui('Add service')}
          </Button>
        )}
        <strong className="ml-auto tabular-nums">
          {ui('Total')} · {formatCents(fields.items.reduce((sum, i) => sum + i.feeCents, 0))}
        </strong>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => save(false)}>
          {ui('Save draft')}
        </Button>
        <Button onClick={review}>{ui('Review billing details')}</Button>
        {visit.status === 'draft' && !visit.history.length && (
          <Button variant="ghost" onClick={() => setDiscard(true)}>
            {ui('Discard draft')}
          </Button>
        )}
        {discard && (
          <Button
            variant="destructive"
            onClick={async () => {
              if (await client.run('ohip/discard', { ...source, confirmed: true })) done();
            }}
          >
            {ui('Confirm deletion')}
          </Button>
        )}
      </div>
      {preview &&
        (preview.issues.length ? (
          <ul role="alert" className="list-disc space-y-1 pl-5 text-destructive">
            {preview.issues.map((issue, i) => (
              <li key={i}>{issue}</li>
            ))}
          </ul>
        ) : (
          <div className="space-y-3 rounded-lg bg-muted p-3">
            {preview.checklist.map((r, i) => (
              <p key={i}>{r}</p>
            ))}
            <label className="flex gap-2">
              <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
              {ui('I verified the visit, codes, requirements and fees.')}
            </label>
            <Button disabled={!confirmed} onClick={() => save(true)}>
              {ui('Mark ready')} · {formatCents(preview.total)}
            </Button>
          </div>
        ))}
      {client.error && <p role="alert">{client.error}</p>}
    </fieldset>
  );
}

function Payment({ noteId, visit, done }: Props) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(noteId);
  const [reference, setReference] = useState(''),
    [day, setDay] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [lines, setLines] = useState<
    Array<Omit<OntarioAdvice, 'status'> & { status: OntarioAdvice['status'] | '' }>
  >(() =>
    visit.fields.items.map((item) => ({ feeCode: item.feeCode, status: '', paidCents: 0, reason: '' })),
  );
  function edit(i: number, patch: Partial<OntarioAdvice>) {
    setLines(lines.map((l, k) => (i === k ? { ...l, ...patch } : l)));
  }
  async function submit() {
    if (
      confirmed &&
      (await client.run('ohip/advice', { noteId, stamp: visit.stamp, reference, day, lines, confirmed }))
    )
      done();
  }
  return (
    <details open={visit.status === 'submitted'} className="rounded-md border p-3">
      <summary className="cursor-pointer font-semibold">{ui('Record remittance or batch error')}</summary>
      <fieldset className="mt-2 space-y-3" disabled={client.busy}>
        <div className="space-y-3" onChange={() => setConfirmed(false)}>
          <div className="grid gap-2 md:grid-cols-2">
            <label>
              {ui('Report reference')}
              <Input maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />
            </label>
            <label>
              {ui('Report date')}
              <Input type="date" value={day} max={visit.today} onChange={(e) => setDay(e.target.value)} />
            </label>
          </div>
          {lines.map((line, i) => {
            const billed = visit.fields.items[i].feeCents;
            return (
              <div key={i} className="rounded-md bg-muted p-3">
                <p className="font-medium">
                  {line.feeCode} · {formatCents(billed)} {line.status && <>→ {formatCents(line.paidCents)}</>}
                </p>
                <div className="grid gap-2 sm:grid-cols-3">
                  <label>
                    {ui('Outcome')}
                    <select
                      className={selectStyle}
                      value={line.status}
                      onChange={(e) =>
                        edit(i, {
                          status: e.target.value as OntarioAdvice['status'],
                          reason: '',
                          paidCents: e.target.value === 'paid' ? billed : 0,
                        })
                      }
                    >
                      <option disabled value="">
                        —
                      </option>
                      <option value="paid">{ui('Paid')}</option>
                      <option value="adjusted">{ui('Adjusted')}</option>
                      {visit.status !== 'paid' && <option value="rejected">{ui('Rejected')}</option>}
                    </select>
                  </label>
                  <label>
                    {ui('Paid in CAD cents')}
                    <Input
                      type="number"
                      min={0}
                      max={999999}
                      readOnly={line.status !== 'adjusted'}
                      value={line.paidCents}
                      onChange={(e) => edit(i, { paidCents: Number(e.target.value) })}
                    />
                  </label>
                  {line.status && line.status !== 'paid' && (
                    <label>
                      {ui('Reason code')}
                      <Input
                        maxLength={12}
                        value={line.reason}
                        onChange={(e) => edit(i, { reason: e.target.value.toUpperCase() })}
                      />
                    </label>
                  )}
                </div>
                {line.reason && <p>{visit.schedule?.rejections[line.reason]}</p>}
              </div>
            );
          })}
        </div>
        <label className="flex gap-2">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          {ui('I verified the full payment for each service against the report.')}
        </label>
        <Button
          disabled={
            !confirmed ||
            !reference.trim() ||
            !day ||
            lines.some((l) => !l.status || (l.status !== 'paid' && !l.reason))
          }
          onClick={submit}
        >
          {ui('Record outcome')} · {formatCents(lines.reduce((n, l) => n + l.paidCents, 0))}
        </Button>
        {client.error && <p role="alert">{client.error}</p>}
      </fieldset>
    </details>
  );
}

export function OhipVisit({
  row,
  done,
  children,
  onHold,
}: {
  onHold: () => void;
  row: VisitAccountRow;
  done: () => void;
  children: ReactNode;
}) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(row.noteId ?? '');
  const [visit, setVisit] = useState<OntarioVisit | null>(null);
  const noteId = row.noteId;
  if (
    !noteId ||
    row.accountId ||
    row.flag === 'documentation' ||
    row.flag === 'conflict' ||
    (row.local && !row.localRevision)
  )
    return <>{children}</>;
  async function toggle() {
    setVisit(visit ? null : await client.run<OntarioVisit>('ohip/open', { noteId }));
  }
  return (
    <div className="min-w-0 space-y-3">
      <Button
        disabled={client.busy}
        aria-expanded={!!visit}
        variant={visit ? 'outline' : 'default'}
        onClick={toggle}
      >
        <ReceiptText />
        {row.local ? ui('Review OHIP claim') : ui('Prepare OHIP claim')}
      </Button>
      {client.error && <p role="alert">{client.error}</p>}
      <div hidden={!!visit || client.busy}>
        <fieldset disabled={!!visit || client.busy} className="min-w-0">
          {children}
        </fieldset>
      </div>
      {visit && (
        <div className="space-y-3 border-l-2 border-primary pl-3">
          <p className="font-medium">
            {visit.patient} · {visit.dob} · •••• {visit.lastFour} {visit.versionCode}
          </p>
          <p>
            {ui('Fee for service')} · {visit.day}
          </p>
          {!visit.eligibility && (
            <p className="text-xs text-muted-foreground">
              {ui('Card format check only. Verify eligibility separately.')}
            </p>
          )}
          {visit.history.map((h) => (
            <details
              key={h.id}
              className="break-words rounded-md bg-muted p-2"
              open={h.decision === 'submitted' && row.local === 'rejected'}
            >
              <summary className="cursor-pointer">
                {h.name} ·{' '}
                {h.decision === 'cancelled'
                  ? ui('Withdrawn')
                  : h.submitted
                    ? ui('Submitted')
                    : ui('File generated')}{' '}
                · {h.reference}
              </summary>
              <p>
                {h.review.source} · {new Date(h.generated).toLocaleString()}
              </p>
              {h.items.map((item, i) => (
                <p key={i}>
                  {item.feeCode} × {item.services} · {formatCents(item.feeCents)}
                </p>
              ))}
              {h.advice.map((a) => (
                <div key={a.reference} className="mt-1 border-t pt-2">
                  <strong>
                    {a.reference} · {a.day}
                  </strong>
                  {a.lines.map((l, i) => (
                    <p key={i}>
                      {l.feeCode} ·{' '}
                      {l.status === 'paid'
                        ? ui('Paid')
                        : l.status === 'rejected'
                          ? ui('Rejected')
                          : ui('Adjusted')}{' '}
                      · {formatCents(l.paidCents)} {l.reason}
                    </p>
                  ))}
                </div>
              ))}
            </details>
          ))}
          {visit.status === 'submitted' || visit.status === 'paid' ? (
            <Payment visit={visit} done={done} noteId={noteId} />
          ) : visit.status === 'batched' ? (
            <p>{ui('Review generated files above.')}</p>
          ) : (
            <ClaimEditor
              visit={visit}
              done={done}
              noteId={noteId}
              update={(next) => {
                setVisit(next);
                if (visit.status === 'ready') onHold();
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
