import { useState } from 'react';
import { OhipPayments } from './OhipPayments';
import { OhipDeposits } from './OhipDeposits';
import { Download, FileCheck2, BookOpen, Files } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { formatCents, ohipBalances, type GeneratedBatch } from '@/lib/ohip';
import type {
  ClinicBilling,
  OntarioProvider,
  OntarioBatch,
  OntarioBook,
  OntarioBookHistory,
  OntarioBookPreview,
  OntarioAdvice,
} from '@/lib/api/database.types';

type Props = { board: ClinicBilling; done: () => void };
const details = 'min-w-0 space-y-3 rounded-lg border bg-card p-3';
const summary = 'flex cursor-pointer flex-wrap items-center gap-2 font-medium';
function download(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.download = name;
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function BookChanges({ preview }: { preview: OntarioBookPreview }) {
  const ui = useUiTranslation();
  const [term, setTerm] = useState('');
  const [limit, more] = useState(30);
  const changes = preview.differences.flatMap((p) => p.changes.map((c) => ({ ...c, from: p.from })));
  const matches = changes.filter((c) => c.code.includes(term.trim().toUpperCase()));
  const labels = { added: ui('Added'), removed: ui('Removed'), changed: ui('Changed') };
  const price = (n: number | null) => (n === null ? ui('Variable rate') : formatCents(n));
  return (
    <>
      <p className="break-all font-mono text-xs text-muted-foreground">
        {ui('SHA-256')} · {preview.checksum}
      </p>
      {preview.differences
        .filter((p) => p.rulesChanged)
        .map((p) => (
          <p key={p.from} className="font-medium">
            {p.from} ·{' '}
            {p.through === null
              ? ui('Period removed')
              : p.previousThrough === null
                ? ui('New period')
                : ui('Dates, source or rules changed')}
          </p>
        ))}
      {changes.length > 0 && (
        <div className="space-y-2">
          <p>
            {Object.entries(labels)
              .map(([key, label]) => label + ' ' + changes.filter((c) => c.kind === key).length)
              .join(' · ')}
          </p>
          <label className="block">
            {ui('Find a fee change')}
            <Input
              type="search"
              value={term}
              onChange={(e) => {
                setTerm(e.target.value);
                more(30);
              }}
            />
          </label>
          <div className="max-h-52 divide-y overflow-y-auto">
            {matches.slice(0, limit).map((c) => (
              <div key={c.from + c.code} className="flex flex-wrap gap-2 py-1 tabular-nums">
                <span>{c.from}</span>
                <strong>{c.code}</strong>
                <span>{labels[c.kind]}</span>
                <span className="ml-auto">
                  {c.kind === 'added' ? '—' : price(c.previous)} →{' '}
                  {c.kind === 'removed' ? '—' : price(c.next)}
                </span>
              </div>
            ))}
            {matches.length > limit && (
              <Button size="sm" variant="outline" onClick={() => more(limit + 30)}>
                {ui('Show more')}
              </Button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function FeeBook({ board, done }: Props) {
  const ui = useUiTranslation(),
    client = useWorkflowClient('ohip-book');
  type InputBook = { schedule: unknown } | { restore: string };
  const [preview, set] = useState<(OntarioBookPreview & { input: InputBook }) | null>(null);
  const [history, setHistory] = useState<OntarioBookHistory | null>(null);
  const [offset, setOffset] = useState(0);
  async function versions(start = 0) {
    const result = await client.run<OntarioBookHistory>('ohip/books', { offset: start });
    if (result) {
      setHistory(result);
      setOffset(start);
    }
  }
  async function compare(input: InputBook) {
    set(null);
    setError(false);
    const result = await client.run<OntarioBookPreview>('ohip/book', input);
    if (result) set({ ...result, input });
  }
  const [error, setError] = useState(false);
  async function inspect(file?: File) {
    set(null);
    setError(false);
    client.setError('');
    if (!file) return;
    try {
      if (file.size > 8 * 1024 * 1024) throw Error();
      const schedule: unknown = JSON.parse(await file.text());
      await compare({ schedule });
    } catch {
      setError(true);
    }
  }
  function periods(list: OntarioBook['periods']) {
    return list.map((r) => (
      <div className="rounded-md bg-muted p-2" key={r.from}>
        <p className="break-words font-medium">{r.source}</p>
        <p>
          {r.from} – {r.through} · {ui('Fee code')} × {r.fees} · {ui('Diagnostic code')} × {r.diagnoses}
        </p>
      </div>
    ));
  }
  return (
    <details className={details}>
      <summary className={summary}>
        <BookOpen className="size-4" />
        {ui('My OHIP fee book')} · {board.feeBook.periods.length}
      </summary>
      {periods(board.feeBook.periods)}
      {!board.feeBook.version && <p>{ui('Manual rates. Verify codes, prices and filing dates.')}</p>}
      <fieldset disabled={client.busy} className="space-y-3">
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            download(
              'ohip-template.json',
              JSON.stringify(
                [
                  {
                    source: '',
                    from: '',
                    through: '',
                    codes: [{ code: '', description: '', requires: [], excludes: [], requirements: [] }],
                    diagnoses: [],
                    rejections: {},
                  },
                ],
                null,
                2,
              ),
            )
          }
        >
          <Download />
          {ui('Download template')}
        </Button>
        <label className="block">
          {ui('Preview fee book (JSON, 8 MB)')}
          <Input
            type="file"
            accept=".json"
            onChange={(e) => {
              void inspect(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        {board.feeBook.version && (
          <div className="space-y-2">
            <Button size="sm" variant="outline" onClick={() => (history ? setHistory(null) : versions())}>
              {ui('Fee book history')}
            </Button>
            {history?.versions.map((v) => (
              <div key={v.version} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
                <span className="min-w-0 break-words">
                  #{v.version} · {new Date(v.installed).toLocaleString()} · {v.source} · × {v.periods}
                </span>
                {board.feeBook.version === v.version ? (
                  <strong>{ui('Current')}</strong>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => compare({ restore: v.version })}>
                    {ui('Preview restoration')}
                  </Button>
                )}
              </div>
            ))}
            {!!history && offset > 0 && (
              <Button size="sm" variant="outline" onClick={() => versions(offset - 10)}>
                {ui('Newer')}
              </Button>
            )}
            {history?.older && (
              <Button size="sm" variant="outline" onClick={() => versions(offset + 10)}>
                {ui('Older')}
              </Button>
            )}
          </div>
        )}
        {(error || client.error) && (
          <p role="alert">{client.error || ui('Check the file format and size.')}</p>
        )}
        {preview && (
          <div className="space-y-2 rounded-lg border p-2">
            <strong>{ui('Preview')}</strong>
            {'restore' in preview.input && <span> · #{preview.input.restore}</span>}
            {periods(preview.periods)}
            <BookChanges key={preview.hash} preview={preview} />
            <p>{ui('Replacing rates requires a new review of ready claims.')}</p>
            <Button
              onClick={async () => {
                if (await client.run('ohip/book', { ...preview.input, approve: preview.hash })) done();
              }}
            >
              {ui('Approve and replace fee book')}
            </Button>
          </div>
        )}
      </fieldset>
    </details>
  );
}

function Generated({ batch, done }: { batch: OntarioBatch; done: () => void }) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(batch.id);
  const [choice, setChoice] = useState(''),
    [reference, setReference] = useState('');
  async function act() {
    const result = await client.run<GeneratedBatch>('ohip/' + choice, {
      id: batch.id,
      confirmed: true,
      ...(choice === 'download' ? {} : { reference }),
    });
    if (!result) return;
    if (choice === 'download') {
      download(result.fileName, result.content);
      setChoice('');
    } else done();
  }
  return (
    <fieldset disabled={client.busy} className="min-w-0 space-y-2 rounded-lg border p-3">
      <p className="break-words font-medium">
        {batch.name} · {batch.count} · {formatCents(batch.total)}
      </p>
      <p className="break-all font-mono text-xs text-muted-foreground">{batch.sha}</p>
      <div className="flex flex-wrap gap-2">
        {[
          ['download', ui('Download')],
          ['submitted', ui('Record upload')],
          ['cancelled', ui('Withdraw file')],
        ].map(([key, text]) => (
          <Button
            key={key}
            size="sm"
            variant={key === choice ? 'secondary' : 'outline'}
            onClick={() => {
              setChoice(key);
              setReference('');
              client.setError('');
            }}
          >
            {text}
          </Button>
        ))}
      </div>
      {choice && (
        <div className="space-y-2">
          {choice !== 'download' && (
            <label className="block">
              {choice === 'submitted' ? ui('Upload reference') : ui('Reason for withdrawal')}
              <Input value={reference} maxLength={100} onChange={(e) => setReference(e.target.value)} />
            </label>
          )}
          <Button
            className="h-auto whitespace-normal"
            disabled={choice !== 'download' && !reference.trim()}
            variant={choice === 'cancelled' ? 'destructive' : 'default'}
            onClick={act}
          >
            {choice === 'submitted'
              ? ui('I uploaded this entire file through GO Secure')
              : choice === 'cancelled'
                ? ui('Never uploaded. Return all claims to draft.')
                : ui('Download to a secure device')}
          </Button>
        </div>
      )}
      {client.error && <p role="alert">{client.error}</p>}
    </fieldset>
  );
}

type WorksheetPreview = {
  hash: string;
  rows: Array<{ position: number; patient: string; lines: OntarioAdvice[]; paid: number; billed: number }>;
};
function Worksheet({ batch, done }: { batch: OntarioBatch; done: () => void }) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(batch.id);
  const [reference, setReference] = useState(''),
    [day, setDay] = useState(''),
    [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<WorksheetPreview | null>(null);
  const [invalid, setInvalid] = useState(false);
  async function issue() {
    const result = await client.run<{ download: string }>('ohip/worksheet', { batchId: batch.id });
    if (result) download('ohip-' + batch.day + '.csv', result.download);
  }
  async function choose(file?: File) {
    setCsv('');
    setInvalid(false);
    setPreview(null);
    if (!file) return;
    try {
      if (file.size > 1024 * 1024) throw Error();
      const text = await file.text();
      if (!text.startsWith('batch,claim,line,fee,billed_cents,outcome,paid_cents,reason')) throw Error();
      setCsv(text);
    } catch {
      setInvalid(true);
    }
  }
  async function submit() {
    const result = await client.run<{ preview?: WorksheetPreview; posted?: number }>('ohip/reconcile', {
      batchId: batch.id,
      reference,
      day,
      csv,
      approval: preview?.hash,
    });
    if (result?.posted) done();
    else setPreview(result?.preview ?? null);
  }
  return (
    <details className={details}>
      <summary className={summary}>
        {batch.name} · {ui('Awaiting payment')} {batch.remaining}
      </summary>
      <fieldset disabled={client.busy} className="space-y-3">
        <p>
          {ui(
            'Use the clinic worksheet only. Enter paid, adjusted or rejected and whole cents for every line. Keep the file secure.',
          )}
        </p>
        <Button variant="outline" size="sm" onClick={issue}>
          <Download />
          {ui('Download worksheet')}
        </Button>
        <div className="grid gap-2 sm:grid-cols-2" onChange={() => setPreview(null)}>
          <label>
            {ui('Report reference')}
            <Input maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />
          </label>
          <label>
            {ui('Report date')}
            <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          </label>
          <label className="sm:col-span-2">
            {ui('Completed worksheet (CSV)')}
            <Input type="file" accept=".csv" onChange={(e) => choose(e.target.files?.[0])} />
          </label>
        </div>
        {preview && (
          <div className="max-h-80 divide-y overflow-auto rounded-md bg-muted p-2">
            {preview.rows.map((r) => (
              <div key={r.position} className="py-2">
                <strong>
                  {r.position} · {r.patient} · {formatCents(r.paid)} / {formatCents(r.billed)}
                </strong>
                {r.lines.map((l, index) => (
                  <div key={index}>
                    {l.feeCode} ·{' '}
                    {l.status === 'paid'
                      ? ui('Paid')
                      : l.status === 'adjusted'
                        ? ui('Adjusted')
                        : ui('Rejected')}{' '}
                    · {formatCents(l.paidCents)} {l.reason}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
        <Button
          className="h-auto whitespace-normal"
          disabled={!csv || !day || !reference.trim()}
          onClick={submit}
        >
          {preview ? (
            <>
              {ui('Approve reviewed payments')} · {preview.rows.length} ·{' '}
              {formatCents(preview.rows.reduce((n, r) => n + r.paid, 0))}
            </>
          ) : (
            ui('Preview')
          )}
        </Button>
        {(invalid || client.error) && (
          <p role="alert">{client.error || ui('Check the file format and size.')}</p>
        )}
      </fieldset>
    </details>
  );
}

function Batches({ board, done }: Props) {
  const ui = useUiTranslation(),
    client = useWorkflowClient('ohip-batches');
  const last = board.provider;
  const [provider, setProvider] = useState<OntarioProvider>({
    providerNumber: last?.providerNumber ?? '',
    groupNumber: last?.groupNumber ?? '0000',
    specialtyCode: last?.specialtyCode ?? '00',
    mohOfficeCode: last?.mohOfficeCode ?? '',
  });
  const [checked, set] = useState<string[]>([]);
  const [confirmed, confirm] = useState(false);
  const ready = board.items.filter(
    (r) =>
      r.noteId && r.local === 'ready' && r.localRevision && r.flag !== 'conflict' && r.flag !== 'amended',
  );
  const selected = ready.filter((r) => checked.includes(r.noteId!));
  const total = selected.reduce((sum, r) => sum + r.amount - (r.carriedFee ?? 0), 0);
  const labels: [keyof OntarioProvider, string, number][] = [
    ['providerNumber', ui('Billing number'), 6],
    ['groupNumber', ui('Group number'), 4],
    ['specialtyCode', ui('Specialty code'), 2],
    ['mohOfficeCode', ui('MOH office'), 1],
  ];
  async function generate() {
    if (!confirmed || !selected.length) return;
    const result = await client.run<GeneratedBatch>('ohip/export', {
      provider,
      confirmed,
      claims: selected.map((r) => ({ noteId: r.noteId, revision: r.localRevision })),
    });
    if (result) {
      download(result.fileName, result.content);
      done();
    }
  }
  return (
    <details className={details} open={board.generated.length > 0}>
      <summary className={summary}>
        <Files className="size-4" />
        {ui('OHIP batches')} · {ui('Ready')} {ready.length} · {ui('File generated')} {board.generated.length}
      </summary>
      <p className="rounded-md border border-warning/60 bg-warning/10 p-3">
        {ui(
          'Test files only. MC EDT conformance is unverified. Files contain patient data. Upload is manual.',
        )}
      </p>
      {!!board.generated.length && (
        <p className="font-medium">{ui('Awaiting upload confirmation across all dates')}</p>
      )}
      {board.generated.map((b) => (
        <Generated key={b.id} done={done} batch={b} />
      ))}
      {!!ready.length && (
        <fieldset className="min-w-0 space-y-3" disabled={client.busy}>
          <div onChange={() => confirm(false)} className="space-y-3">
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {labels.map(([field, label, len]) => (
                <label key={field}>
                  {label}
                  <Input
                    value={provider[field]}
                    maxLength={len}
                    onChange={(e) => setProvider({ ...provider, [field]: e.target.value.toUpperCase() })}
                  />
                </label>
              ))}
            </div>
            <div className="max-h-72 divide-y overflow-y-auto">
              {ready.map((r) => (
                <label key={r.noteId} className="flex flex-wrap items-center gap-2 py-2">
                  <input
                    type="checkbox"
                    checked={checked.includes(r.noteId!)}
                    disabled={!checked.includes(r.noteId!) && checked.length >= 100}
                    onChange={(e) =>
                      set(
                        e.target.checked ? [...checked, r.noteId!] : checked.filter((id) => id !== r.noteId),
                      )
                    }
                  />
                  <span className="font-medium">{r.patient}</span>
                  {r.day} · {r.localItems?.map((i) => i.feeCode).join(', ')}
                  <span className="ml-auto tabular-nums">{formatCents(r.amount - (r.carriedFee ?? 0))}</span>
                </label>
              ))}
            </div>
          </div>
          <label className="flex gap-2">
            <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
            {ui('I checked the provider and selected claims for testing.')}
          </label>
          <Button
            className="h-auto whitespace-normal"
            disabled={
              !confirmed || !selected.length || labels.some(([k, , len]) => provider[k].length !== len)
            }
            onClick={generate}
          >
            <Download />
            {ui('Generate test file')} · {selected.length} · {formatCents(total)}
          </Button>
          {client.error && <p role="alert">{client.error}</p>}
        </fieldset>
      )}
    </details>
  );
}

export function OhipLedger(props: Props) {
  const ui = useUiTranslation();
  const { rows, totals, buckets } = ohipBalances(props.board.items);
  const metrics = [
    [ui('In preparation'), totals.preparing],
    [ui('Submitted'), totals.submitted],
    [ui('Paid'), totals.paid],
    [ui('Awaiting payment'), totals.awaiting],
    [ui('Rejected'), totals.rejected],
    [ui('Payment difference'), totals.difference],
  ] as const;
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-2 text-base font-semibold">
        <FileCheck2 className="size-5 text-primary" />
        {ui('OHIP billing')} · {rows.length}
      </h3>
      {!!rows.length && (
        <>
          <dl className="grid grid-cols-2 gap-2 rounded-lg bg-muted p-3 md:grid-cols-3">
            {metrics.map(([key, value]) => (
              <div key={key}>
                <dt className="text-xs text-muted-foreground">{key}</dt>
                <dd className="font-medium tabular-nums">{formatCents(value)}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span>{ui('Days since upload')}</span>
            {['0–29', '30–59', '60–89', '90+'].map((k, i) => (
              <span key={k}>
                {k} · {formatCents(buckets[i])}
              </span>
            ))}
            <Button
              size="sm"
              variant="outline"
              disabled={props.board.more}
              onClick={() =>
                download(
                  'ohip-totals.csv',
                  [
                    'preparing_cents,submitted_cents,paid_cents,awaiting_cents,rejected_cents,variance_cents,age_0_29,age_30_59,age_60_89,age_90_plus',
                    [...metrics.map(([, n]) => n), ...buckets].join(','),
                  ].join('\r\n'),
                )
              }
            >
              <Download />
              {ui('Export totals')}
            </Button>
          </div>
        </>
      )}
      {!!props.board.submitted.length && (
        <details className={details}>
          <summary className={summary}>
            {ui('Payment worksheets across all dates')} · {props.board.submitted.length}
          </summary>
          {props.board.submitted.map((batch) => (
            <Worksheet key={batch.id} batch={batch} done={props.done} />
          ))}
        </details>
      )}
      <OhipPayments done={props.done} reminders={props.board.paymentReminders} />
      <OhipDeposits />
      <FeeBook {...props} />
      <Batches {...props} />
    </section>
  );
}
