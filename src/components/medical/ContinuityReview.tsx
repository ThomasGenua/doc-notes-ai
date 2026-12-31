import {Responses} from './Postvisit';
import { ContactLog } from './DeliveryReview';
import type {VisitCheck} from '@/lib/api/database.types';
import { useState } from 'react';
import { ClipboardList, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import type { ContinuityItem, ContinuityTimeline } from '@/lib/api/database.types';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { formatClinicTime } from '@/lib/clinicTime';
import { MeasurementReview } from './MeasurementReview';
import { ChartReviewPanel } from './ChartReviewPanel';
import { RefillReview } from './RefillReview';

const field = 'rounded-md border bg-background p-2 text-sm';
type TimelineProps = { patientId: string; onOpenNote?: (id: string) => void };
type Schedule = {
  name: string;
  items: Array<{ id: string; start: string; minutes: number; review: string }>;
  more: boolean;
};
type Queue = {checks?:{items:VisitCheck[];more:boolean};faxes?:{id:string;at:string;pages:number}[]; items: ContinuityItem[]; ai: boolean; provider: string; more: boolean };
type Detail = {
  patient: ContinuityTimeline['patient'];
  hash: string;
  text: string;
  task: { title: string; due_date: string; status: string } | null;
};
type Classification = { quote: string; category: string; action: string };

function ScheduleImport({ patientId, identity }: TimelineProps & { identity?: string }) {
  const ui = useUiTranslation();
  const client = useWorkflowClient('schedule-' + patientId);
  const [chart, showChart] = useState<{
    name: string;
    more: boolean;
    items: {
      kind: string;
      id: string;
      label: string | null;
      date: string | null;
      status: string | null;
      verification: string | null;
    }[];
  } | null>(null);
  const [external, reference] = useState('');
  const [verified, verify] = useState(false);
  const [linked, mark] = useState(false);
  const [patientRef, setRef] = useState('');
  const [data, setData] = useState<Schedule | null>(null);
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [selection, setSelection] = useState('');
  const input = { patientId, patientRef, confirmed: true };
  const item = data?.items.find((i) => i.id === selection);
  return (
    <fieldset className="space-y-2" disabled={client.busy}>
      <div className="flex flex-wrap items-end gap-2">
        <label>
          {ui('EMR patient ID')}
          <Input
            value={patientRef}
            onChange={(e) => {
              setData(null);
              showChart(null);
              verify(false);
              mark(false);
              setRef(e.target.value);
              setStatus('');
            }}
          />
        </label>
        <Button
          variant="outline"
          disabled={!patientRef.trim()}
          onClick={async () => {
            setStatus('');
            setSelection('');
            setType('');
            setData(await client.run<Schedule>('emr-context/list', input));
          }}
        >
          {ui('Verify chart and load EMR appointments')}
        </Button>
        <Button
          variant="outline"
          disabled={!patientRef.trim()}
          onClick={async () => {
            showChart(null);
            showChart(await client.run<NonNullable<typeof chart>>('emr-context/chart', input));
          }}
        >
          {ui('Verify and read external chart')}
        </Button>
      </div>
      {identity && (
        <details className="rounded-md border p-3">
          <summary className="cursor-pointer">{ui('Link a clinic chart identifier')}</summary>
          <label className="block py-2">
            {ui('External chart number')}
            <Input
              value={external}
              maxLength={120}
              onChange={(e) => {
                reference(e.target.value);
                verify(false);
                mark(false);
              }}
            />
          </label>
          <label className="block">
            <input type="checkbox" checked={verified} onChange={(e) => verify(e.target.checked)} />{' '}
            {ui(
              'I checked the local name and birth date against the EMR and approve linking these identifiers.',
            )}
          </label>
          <Button
            size="sm"
            variant="outline"
            className="mt-2"
            disabled={!verified || !patientRef.trim() || !external.trim()}
            onClick={async () => {
              mark(false);
              verify(false);
              const result = await client.run<{ linked: boolean }>('emr-context/link', {
                ...input,
                identity,
                external,
              });
              if (result?.linked) mark(true);
            }}
          >
            {ui('Verify and link')}
          </Button>
          {linked && <p role="status">{ui('Chart identifier verified')}</p>}
        </details>
      )}
      {chart && (
        <div className="space-y-2 rounded-md border p-3">
          <strong>{chart.name}</strong>
          <p>{ui('Read-only chart entries. Verify status and completeness in the source EMR before use.')}</p>
          {chart.items.map((r) => (
            <p key={r.kind + r.id} className="break-words border-t pt-2">
              {r.kind} / {r.id} · {r.label ?? ui('Check original')} ·{' '}
              {[r.date, r.status, r.verification].filter(Boolean).join(' · ')}
            </p>
          ))}
          {!chart.items.length && <p>{ui('No matching items')}</p>}
          {chart.more && <p role="alert">{ui('Partial chart. Check the EMR for additional records.')}</p>}
        </div>
      )}
      {data && (
        <>
          <p>{data.name}</p>
          {!data.items.length && <p>{ui('No matching visits')}</p>}
          {data.more && <p>{ui('Partial list. Check the EMR for more bookings.')}</p>}
          {data.items.map((a) => (
            <label className="block" key={a.id}>
              <input
                type="radio"
                name="emr-appointment"
                checked={selection === a.id}
                onChange={() => {
                  setSelection(a.id);
                  setType('');
                }}
              />{' '}
              {formatClinicTime(new Date(a.start), 'yyyy-MM-dd HH:mm')} ·{' '}
              {ui('{count} minutes', { count: a.minutes })} · {a.id}
            </label>
          ))}
          {item && (
            <div className="flex flex-wrap gap-2">
              <select
                className={field}
                aria-label={ui('Visit type')}
                value={type}
                onChange={(e) => setType(e.target.value)}
              >
                <option value="">{ui('Visit type')}</option>
                {['new-patient', 'follow-up', 'telehealth', 'annual-physical', 'urgent'].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
              <Button
                disabled={!type}
                onClick={async () => {
                  const result = await client.run<{ status: string }>('emr-context/import', {
                    ...input,
                    type,
                    appointment: item.id,
                    review: item.review,
                  });
                  if (result) {
                    setStatus(result.status);
                    setData(null);
                  }
                }}
              >
                {ui('Confirm schedule import')}
              </Button>
            </div>
          )}
        </>
      )}
      {status && <p role="status">{status}</p>}
      {client.error && <p role="alert">{client.error}</p>}
    </fieldset>
  );
}

export function ContinuityTimelinePanel({ patientId, onOpenNote }: TimelineProps) {
  const ui = useUiTranslation();
  const client = useWorkflowClient('timeline-' + patientId);
  const [data, setData] = useState<ContinuityTimeline | null>(null);
  const [filter, setFilter] = useState('');
  const [rx, setRx] = useState('');
  async function load() {
    setRx('');
    setData(null);
    setData(await client.run<ContinuityTimeline>('continuity/timeline', { patientId }));
  }
  return (
    <details className="my-3 space-y-3 rounded-xl border bg-card p-4 text-sm">
      <summary className="cursor-pointer font-semibold">
        {ui('Chart trends, research alerts and EMR schedule')}
      </summary>
      <Button size="sm" variant="outline" disabled={client.busy} onClick={load}>
        {ui('Review chart history')}
      </Button>
      {client.error && <p role="alert">{client.error}</p>}
      {data && (
        <>
          <p className="font-medium">
            {data.patient.first_name} {data.patient.last_name} · {data.patient.date_of_birth}
          </p>
          {data.brief && data.patient && (
            <ChartBrief key={patientId} patientId={patientId} onOpenNote={onOpenNote} brief={data.brief} />
          )}
          <MeasurementReview key={patientId} patientId={patientId} history={data.history} patient={data.patient} onOpenNote={onOpenNote} />
          <ChartReviewPanel
            key={[patientId, ...data.watches.filter((w) => w.linked).map((w) => w.generation)].join('/')}
            patientId={patientId}
            onOpenNote={onOpenNote}
          />
          <ScheduleImport key={'emr-' + patientId} patientId={patientId} identity={data.identity} />
          <h3 className="font-semibold">{ui('Research alerts for this chart')}</h3>
          <p className="text-muted-foreground">
            {ui('Link a followed question locally. Review new citations in End of Day.')}
          </p>
          {data.watches.map((w) => (
            <label key={w.generation} className="flex items-center gap-2">
              <input
                type="checkbox"
                disabled={client.busy}
                checked={w.linked}
                onChange={async () => {
                  const next = await client.run<ContinuityTimeline>('continuity/link', {
                    patientId,
                    generation: w.generation,
                    follow: !w.linked,
                  });
                  if (next) setData(next);
                }}
              />
              {w.name} · {w.state}
            </label>
          ))}
          {data.limited && <p>{ui('Showing up to 100 chart events and 50 lab results.')}</p>}
          <Input
            type="search"
            aria-label={ui('Filter chart history')}
            placeholder={ui('Filter chart history')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-left">
              <thead>
                <tr>
                  {[ui('Date'), ui('Test'), ui('Previous result'), ui('Result'), ui('Reference range')].map(
                    (v) => (
                      <th key={v} className="py-2 pr-3">
                        {v}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {data.labs
                  .filter((r) => r.name.toLowerCase().includes(filter.toLowerCase()))
                  .map((r) => (
                    <tr key={r.id} className="border-t">
                      <td className="whitespace-nowrap py-2 pr-3">{r.day}</td>
                      <td>{r.name}</td>
                      <td>{r.priorDay ? r.prior + ' · ' + r.priorDay : '—'}</td>
                      <td className={r.flagged ? 'font-semibold text-destructive' : ''}>
                        {r.value} {r.unit} {r.flagged && ui('Flagged')}
                      </td>
                      <td>{r.range}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <div className="max-h-72 divide-y overflow-y-auto">
            {data.history
              .filter((h) => h.label.toLowerCase().includes(filter.toLowerCase()))
              .map((h) => (
                <div key={h.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span>
                    {h.day?.slice(0, 10)} · {h.kind} · {h.label}
                  </span>
                  {h.kind === 'note' && onOpenNote && (
                    <Button size="sm" variant="outline" onClick={() => onOpenNote(h.id)}>
                      {ui('Open note')}
                    </Button>
                  )}
                  {h.kind === 'prescription' && (
                    <Button variant="outline" size="sm" onClick={() => setRx(h.id)}>
                      {ui('Refill review')}
                    </Button>
                  )}
                </div>
              ))}
          </div>
          {rx && <RefillReview kind="prescription" patientId={patientId} sourceId={rx} />}
        </>
      )}
    </details>
  );
}

function Review({
  row,
  queue,
  onOpenPatient,
}: {
  row: ContinuityItem;
  queue: Queue;
  onOpenPatient?: (id: string) => void;
}) {
  const ui = useUiTranslation();
  const client = useWorkflowClient(row.kind + row.sourceId + row.patientId);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [suggestion, setSuggestion] = useState<Classification | null>(null);
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [high, setHigh] = useState(false);
  const [approved, setApproved] = useState(false);
  const { patientId, sourceId, kind } = row;
  const scope = { patientId, sourceId, kind };
  async function inspect() {
    setDetail(null);
    setSuggestion(null);
    setApproved(false);
    setTitle('');
    setDue('');
    setHigh(false);
    setDetail(await client.run<Detail>('continuity/read', scope));
  }
  const actionLabels = {
    review: ui('Review'),
    call: ui('Call'),
    verify: ui('Verify'),
    reconcile: ui('Reconcile'),
    coordinate: ui('Coordinate'),
  };
  return (
    <fieldset className="space-y-3 rounded-lg border p-3" disabled={client.busy}>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={inspect}>
          {ui('Inspect source')}
        </Button>
        {onOpenPatient && (
          <Button size="sm" variant="outline" onClick={() => onOpenPatient(patientId)}>
            {ui('Open chart')}
          </Button>
        )}
      </div>
      {client.error && <p role="alert">{client.error}</p>}
      {detail && (
        <>
          <p>
            {detail.patient.first_name} {detail.patient.last_name} · {detail.patient.date_of_birth}
          </p>
          <pre
            className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-3 font-sans"
            translate="no"
          >
            {detail.text}
          </pre>
          {queue.ai && ['lab', 'message', 'document'].includes(kind) && (
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                const result = await client.run<Classification>('continuity/suggest', {
                  ...scope,
                  hash: detail.hash,
                  confirmed: true,
                });
                setSuggestion(result);
              }}
            >
              {ui('Send this source for AI classification')} · {queue.provider}
            </Button>
          )}
          {suggestion && (
            <div className="border-l-2 border-primary pl-3">
              <strong>
                {ui('AI suggestion')} · {suggestion.category}
              </strong>
              <blockquote>{suggestion.quote}</blockquote>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setApproved(false);
                  setTitle(
                    actionLabels[suggestion.action as keyof typeof actionLabels] +
                      ' · ' +
                      suggestion.category,
                  );
                }}
              >
                {actionLabels[suggestion.action as keyof typeof actionLabels]} +
              </Button>
            </div>
          )}
          {detail.task ? (
            <p role="status">
              {detail.task.title} · {detail.task.due_date} · {detail.task.status}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-2">
                <label className="grow">
                  {ui('Follow-up action')}
                  <Input
                    maxLength={180}
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      setApproved(false);
                    }}
                  />
                </label>
                <label>
                  {ui('Due date')}
                  <Input
                    type="date"
                    value={due}
                    onChange={(e) => {
                      setDue(e.target.value);
                      setApproved(false);
                    }}
                  />
                </label>
              </div>
              <label className="block">
                <input
                  type="checkbox"
                  checked={high}
                  onChange={(e) => {
                    setHigh(e.target.checked);
                    setApproved(false);
                  }}
                />{' '}
                {ui('High priority')}
              </label>
              <label className="block">
                <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} />{' '}
                {ui('I checked the source and follow-up plan.')}
              </label>
              <Button
                disabled={!approved || !title.trim() || !due}
                onClick={async () => {
                  const task = await client.run<Detail['task']>('continuity/track', {
                    ...scope,
                    title,
                    due,
                    hash: detail.hash,
                    confirmed: true,
                    priority: high ? 'high' : 'medium',
                  });
                  if (task) setDetail({ ...detail, task });
                }}
              >
                {ui('Create follow-up task')}
              </Button>
            </>
          )}
          {['document', 'prescription', 'message'].includes(kind) && (
            <RefillReview
              patientId={patientId}
              sourceId={sourceId}
              kind={kind === 'message' ? 'portal' : kind === 'prescription' ? 'prescription' : 'document'}
            />
          )}
        </>
      )}
    </fieldset>
  );
}

function ChartBrief({
  brief,
  onOpenNote,
  patientId,
}: TimelineProps & { brief: NonNullable<ContinuityTimeline['brief']> }) {
  const ui = useUiTranslation();
  const api = useWorkflowClient('brief-' + patientId);
  const [source, show] = useState<{ stamp: string; detail: string } | null>(null);
  return (
    <section className="space-y-3 rounded-lg border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{ui('Since the last signed visit')}</h3>
        {brief.anchor && onOpenNote && (
          <Button size="sm" variant="outline" onClick={() => onOpenNote(brief.anchor!.id)}>
            {ui('Open note')} · {new Date(brief.anchor.at).toLocaleDateString()}
          </Button>
        )}
      </div>
      {!brief.anchor && <p>{ui('No signed visit to compare. Showing open work only.')}</p>}
      {[true, false].map((pending) => {
        const rows = brief.items.filter((r) => r.pending === pending);
        if (!rows.length) return null;
        return (
          <div key={String(pending)}>
            <h4 className="font-medium">
              {pending ? ui('Open work and investigations') : ui('New or updated records')}
            </h4>
            {rows.map((r) => (
              <div key={r.stamp} className="border-t py-2">
                <button
                  type="button"
                  disabled={api.busy}
                  className="w-full text-left text-primary underline underline-offset-2"
                  aria-expanded={source?.stamp === r.stamp}
                  onClick={async () => {
                    show(null);
                    if (source?.stamp === r.stamp) return;
                    const result = await api.run<{ detail: string }>('continuity/brief-source', {
                      patientId,
                      stamp: r.stamp,
                    });
                    if (result) show({ stamp: r.stamp, detail: result.detail });
                  }}
                >
                  {r.kind} · {r.label} · {new Date(r.at).toLocaleDateString()}{' '}
                  {r.due && ' · ' + ui('Due') + ' ' + r.due}
                </button>
                {source?.stamp === r.stamp && (
                  <div className="whitespace-pre-wrap break-words rounded-md bg-background p-2">
                    {source.detail}
                    {r.noteId && onOpenNote && (
                      <Button size="sm" variant="outline" onClick={() => onOpenNote(r.noteId!)}>
                        {ui('Open note')}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        );
      })}
      {!brief.items.length && <p>{ui('No matching items')}</p>}
      {brief.partial && <p role="status">{ui('Showing up to 20 items per group. Review the full chart.')}</p>}
      {api.error && <p role="alert">{api.error}</p>}
    </section>
  );
}

export function ContinuityReview({ onOpenPatient,onOpenFax }: { onOpenPatient?: (id: string) => void;onOpenFax?:(id:string)=>void }) {
  const ui = useUiTranslation();
  const client = useWorkflowClient('continuity');
  const [queue, setQueue] = useState<Queue | null>(null);
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState('');
  const labels = {
    message: ui('Messages'),
    lab: ui('Lab results'),
    document: ui('Reviewed documents'),
    prescription: ui('Renewals'),
    referral: ui('Referrals'),
    research: ui('Research'),
  };
  const items = queue?.items.filter((i) => !filter || filter === i.kind);
  return (
    <details className="space-y-3 rounded-xl border bg-card p-4 text-sm">
      <summary className="cursor-pointer font-semibold">
        <ClipboardList className="mr-2 inline size-5 text-primary" />
        {ui('Clinical inbox and follow-up')}
      </summary>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={client.busy}
          onClick={async () => {
            setSelected('');
            setQueue(await client.run<Queue>('continuity/list', {}));
          }}
        >
          {ui('Load recent items')}
        </Button>
        {queue && (
          <select
            className={field}
            aria-label={ui('Filter by source')}
            value={filter}
            onChange={(e) => {
              setSelected('');
              setFilter(e.target.value);
            }}
          >
            <option value="">{ui('All sources')}</option>
            {Object.entries(labels).map(([k, v]) => (
              <option key={k} value={k}>
                {v} ({queue.items.filter((i) => i.kind === k).length})
              </option>
            ))}
          </select>
        )}
      </div>
      {client.error && <p role="alert">{client.error}</p>}
      <ContactLog open={onOpenPatient}/>
      <Responses checks={queue?.checks} open={onOpenPatient} reload={async()=>setQueue(await client.run<Queue>('continuity/list',{}))}/>
      {!!queue?.faxes?.length&&<details className="rounded border p-3"><summary>{ui('Held faxes · verify patient in document intake')} · {Math.min(50,queue.faxes.length)}{queue.faxes.length>50?' +':''}</summary>
      {queue.faxes.slice(0,50).map(f=><p key={f.id}>{formatClinicTime(new Date(f.at),'yyyy-MM-dd HH:mm')} · {ui('Pages')} {f.pages} {onOpenFax&&<Button type="button" variant="link" size="sm" onClick={()=>onOpenFax(f.id)}>{ui('Sort document')}</Button>}</p>)}</details>}
      {queue?.more && <p>{ui('Up to 50 recent items per source.')}</p>}
      {items?.length === 0 && <p>{ui('No matching items')}</p>}
      <div className="max-h-[65vh] divide-y overflow-auto">
        {items?.map((row) => {
          const key = row.kind + row.patientId + row.sourceId;
          return (
            <div key={key} className="py-2">
              <button
                aria-expanded={selected === key}
                type="button"
                className="flex w-full flex-wrap items-center gap-2 py-2 text-left"
                onClick={() => setSelected(selected === key ? '' : key)}
              >
                <span className="text-xs font-medium text-primary">{labels[row.kind]}</span>
                {row.priority===1&&<strong className="text-destructive">{ui('Flagged')}</strong>}
                <strong>{row.patient}</strong>
                {row.priority&&<span className="text-xs">{row.kind==='message'&&/^Refill Request:/i.test(row.label??'')||row.kind==='prescription'?ui('Review renewal'):row.kind==='lab'?ui('Review result'):row.kind==='document'?ui('Verify filing'):row.kind==='message'?ui('Review reply'):ui('Review')}</span>}
                <span>{row.label}</span>
                <span className="ml-auto text-xs text-muted-foreground">
                  {row.detail} · {row.at?.slice(0, 10)}
                </span>
                <ChevronRight className="size-4" />
              </button>
              {selected === key && queue && <Review row={row} queue={queue} onOpenPatient={onOpenPatient} />}
            </div>
          );
        })}
      </div>
    </details>
  );
}
