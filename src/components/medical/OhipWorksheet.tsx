import { useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { OhipMapping } from './OhipMapping';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { downloadOhipFile, formatCents } from '@/lib/ohip';
import type { OntarioAdvice, OntarioBatch } from '@/lib/api/database.types';

type WorksheetPreview = {
  hash: string;
  rows: Array<{
    position: number;
    patient: string;
    lines: OntarioAdvice[];
    paid: number;
    billed: number;
    previous?: { reference: string; day: string; lines: OntarioAdvice[] };
  }>;
};
function change(row: WorksheetPreview['rows'][number]) {
  return row.paid - (row.previous?.lines.reduce((sum, line) => sum + line.paidCents, 0) ?? 0);
}
type Props = {
  done: () => void;
} & (
  | { adjustments?: false; batch: OntarioBatch }
  | { adjustments: true; batch: Pick<OntarioBatch, 'id' | 'name'> }
);

export function OhipWorksheet({ batch, adjustments, done }: Props) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(batch.id);
  const [reference, setReference] = useState(''),
    [day, setDay] = useState(''),
    [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<WorksheetPreview | null>(null);
  const [partner, mode] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [reading, setReading] = useState(false);
  const target = { batchId: batch.id, adjustments: adjustments || undefined };
  const label = (line: OntarioAdvice) =>
    line.status === 'paid' ? ui('Paid') : line.status === 'adjusted' ? ui('Adjusted') : ui('Rejected');
  async function issue() {
    const result = await client.run<{ download: string }>('ohip/worksheet', target);
    if (result)
      downloadOhipFile(
        adjustments === true ? 'ohip-adjustments-' + batch.id + '.csv' : 'ohip-' + batch.day + '.csv',
        result.download,
      );
  }
  async function choose(file?: File) {
    setCsv('');
    setInvalid(false);
    setPreview(null);
    if (!file) return;
    setReading(true);
    try {
      if (file.size > 1024 * 1024) throw Error();
      const text = await file.text();
      const header =
        (adjustments ? 'payment_version' : 'batch') +
        ',claim,line,fee,billed_cents,outcome,paid_cents,reason';
      if (text.split(/\r|\n/, 1)[0] !== header) throw Error();
      setCsv(text);
    } catch {
      setInvalid(true);
    } finally {
      setReading(false);
    }
  }
  async function submit() {
    const result = await client.run<{ preview?: WorksheetPreview; posted?: number }>('ohip/reconcile', {
      ...target,
      reference,
      day,
      csv,
      approval: preview?.hash,
    });
    if (result?.posted) done();
    else setPreview(result?.preview ?? null);
  }
  return (
    <details className="min-w-0 space-y-3 rounded-lg border bg-card p-3">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 font-medium">
        {batch.name} ·{' '}
        {adjustments === true ? (
          ui('Revise payments for this file')
        ) : (
          <>
            {ui('Awaiting payment')} {batch.remaining}
          </>
        )}
      </summary>
      <fieldset disabled={client.busy || reading} className="space-y-3">
        <label className="block">
          <input
            type="checkbox"
            checked={partner}
            onChange={(e) => {
              mode(e.target.checked);
              void choose();
            }}
          />{' '}
          {ui('Map a partner payment file')}
        </label>
        {!partner && (
          <p>
            {adjustments
              ? ui(
                  'This worksheet covers all previously paid claims in the file. Enter full revised amounts in cents. Leave rejected services unchanged. Only changed claims will post. Keep the file secure.',
                )
              : ui(
                  'Use the clinic worksheet only. Enter paid, adjusted or rejected and whole cents for every line. Keep the file secure.',
                )}
          </p>
        )}
        <Button variant="outline" size="sm" onClick={issue}>
          <Download />
          {ui('Download worksheet')}
        </Button>
        <div className="grid gap-2 sm:grid-cols-2" onChange={() => setPreview(null)}>
          <label>
            {adjustments ? ui('New report reference') : ui('Report reference')}
            <Input maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />
          </label>
          <label>
            {adjustments ? ui('New report date') : ui('Report date')}
            <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          </label>
          {partner ? (
            <OhipMapping
              revised={!!adjustments}
              reset={() => {
                setPreview(null);
                setCsv('');
              }}
              apply={setCsv}
              reading={setReading}
            />
          ) : (
            <label className="sm:col-span-2">
              {ui('Completed worksheet (CSV)')}
              <Input type="file" accept=".csv" onChange={(e) => choose(e.target.files?.[0])} />
            </label>
          )}
        </div>
        {preview && (
          <div className="max-h-80 divide-y overflow-auto rounded-md bg-muted p-2">
            {preview.rows.map((r) => (
              <div key={r.position} className="py-2">
                <strong>
                  {r.position} · {r.patient} · {formatCents(r.paid)} / {formatCents(r.billed)}
                </strong>
                {r.previous && (
                  <p className="break-words text-sm">
                    {ui('Report reference')} · {r.previous.reference} · {r.previous.day}
                  </p>
                )}
                {r.lines.map((l, index) => {
                  const before = r.previous?.lines[index];
                  return (
                    <div key={index}>
                      {l.feeCode} ·{' '}
                      {before && (
                        <>
                          {label(before)} · {formatCents(before.paidCents)} {before.reason} →{' '}
                        </>
                      )}
                      {label(l)} · {formatCents(l.paidCents)} {l.reason}
                    </div>
                  );
                })}
                {r.previous && (
                  <p className="font-medium">
                    {ui('Change in payment')} · {formatCents(change(r))}
                  </p>
                )}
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
              {adjustments && ui('Change in payment')}{' '}
              {formatCents(preview.rows.reduce((n, r) => n + change(r), 0))}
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
