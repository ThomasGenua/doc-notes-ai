import { ResultReviewButton, ResultReviewHost } from './ResultReviewDialog';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useReviewDisclosure } from '@/hooks/useReviewDisclosure';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { ContinuityTimeline, MeasurementWindow } from '@/lib/api/database.types';
import { formatClinicTime } from '@/lib/clinicTime';
import { useWorkflowClient } from '@/lib/connectedWorkflows';

type Props = Pick<ContinuityTimeline, 'history'> & {
  patientId: string;
  patient?: ContinuityTimeline['patient'];
  onOpenNote?: (id: string) => void;
};
type Series = MeasurementWindow['series'][number];

export function MeasurementReview({ history, patientId, onOpenNote, patient }: Props) {
  const ui = useUiTranslation();
  const [open, setOpen] = useReviewDisclosure();
  const anchors = history.filter((h) => h.day && (h.kind === 'note' || h.kind === 'prescription'));
  if (!anchors.length) return null;
  return (
    <ResultReviewHost key={patientId}>
      <section className="rounded-lg border p-3 space-y-3 min-w-0">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-auto whitespace-normal"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {ui('Compare labs around a visit or prescription')}
        </Button>
        {open && (
          <Compare
            key={patientId}
            history={anchors}
            patientId={patientId}
            patient={patient}
            onOpenNote={onOpenNote}
          />
        )}
      </section>
    </ResultReviewHost>
  );
}

function Compare({ history, patientId, onOpenNote, patient }: Props) {
  const ui = useUiTranslation();
  const client = useWorkflowClient('measurements-' + patientId);
  const [index, setIndex] = useState(0);
  const [days, setDays] = useState(90);
  const [data, setData] = useState<MeasurementWindow | null>(null);
  const [series, setSeries] = useState(0);
  const anchor = history[index];
  function clear() {
    setData(null);
    setSeries(0);
    client.setError('');
  }
  async function load() {
    clear();
    const old = data?.series[series];
    const result = await client.run<MeasurementWindow>('continuity/measurement-window', {
      patientId,
      sourceId: anchor.id,
      kind: anchor.kind,
      days,
    });
    if (result && old)
      setSeries(
        Math.max(
          0,
          result.series.findIndex((s) => s.name === old.name && s.unit === old.unit),
        ),
      );
    setData(result);
  }
  const kinds = {
    prescription: ui('Prescription'),
    note: ui('Signed visit'),
    expected: ui('Expected result'),
  };
  return (
    <>
      <p className="text-muted-foreground text-xs">
        {ui('Dates reflect signing or prescribing. Changes do not establish a cause.')}
      </p>
      <fieldset className="flex flex-wrap gap-3 items-end min-w-0" disabled={client.busy}>
        <label className="grid min-w-0 flex-1 basis-56 gap-1">
          {ui('Chart event')}
          <select
            className="min-w-0 w-full border p-2 bg-background rounded"
            value={index}
            onChange={(e) => {
              clear();
              setIndex(Number(e.target.value));
            }}
          >
            {history.map((a, i) => (
              <option key={a.kind + a.id} value={i}>
                {formatClinicTime(new Date(a.day), 'yyyy-MM-dd')} ·{' '}
                {a.kind === 'note' ? kinds.note : kinds.prescription} · {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          {ui('Days on each side')}
          <select
            className="border p-2 bg-background rounded"
            value={days}
            onChange={(e) => {
              clear();
              setDays(Number(e.target.value));
            }}
          >
            {[30, 90, 180].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <Button type="button" size="sm" disabled={!anchor} onClick={load}>
          {ui('Compare results')}
        </Button>
      </fieldset>
      {client.error && <p role="alert">{client.error}</p>}
      {data && (
        <>
          <div className="flex gap-2 items-center flex-wrap">
            <strong>
              {data.day} · {data.label}
            </strong>
            {anchor.kind === 'note' && onOpenNote && (
              <Button variant="link" type="button" size="sm" onClick={() => onOpenNote(anchor.id)}>
                {ui('Open note')}
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {data.start} – {data.through}
          </p>
          {data.partial && (
            <p role="status">{ui('Only the latest 400 results are shown. Comparison disabled.')}</p>
          )}
          {data.series.length === 0 ? (
            <p>{ui('No numeric results in this period.')}</p>
          ) : (
            <>
              <label className="grid gap-1">
                {ui('Test and unit')}
                <select
                  className="w-full min-w-0 border p-2 bg-background rounded"
                  value={series}
                  onChange={(e) => setSeries(Number(e.target.value))}
                >
                  {data.series.map((s, i) => (
                    <option key={i} value={i}>
                      {s.name} · {s.unit || ui('Unit missing')} ({s.points.length})
                    </option>
                  ))}
                </select>
              </label>
              <Readings
                key={series}
                eventDay={data.day}
                patient={[patient?.first_name, patient?.last_name, patient?.date_of_birth]
                  .filter(Boolean)
                  .join(' ')}
                refresh={load}
                patientId={patientId}
                series={data.series[series]}
                partial={data.partial}
              />
            </>
          )}
          {data.events.length > 0 && (
            <details>
              <summary className="cursor-pointer">
                {ui('Other chart events')} · {data.events.length}
                {data.moreEvents ? ' +' : ''}
              </summary>
              <ol className="text-xs space-y-1 max-h-56 overflow-y-auto pt-2">
                {data.events.map((e) => (
                  <li key={e.kind + e.id}>
                    {e.day} · {kinds[e.kind]} · {e.label}
                    {e.kind === 'note' && onOpenNote && (
                      <Button size="sm" variant="link" type="button" onClick={() => onOpenNote(e.id)}>
                        {ui('Open note')}
                      </Button>
                    )}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </>
      )}
    </>
  );
}

function Readings({
  series,
  patientId,
  partial,
  eventDay,
  patient,
  refresh,
}: {
  series: Series;
  patientId: string;
  partial: boolean;
  eventDay: string;
  patient: string;
  refresh: () => void;
}) {
  const ui = useUiTranslation();
  const { run, error, busy } = useWorkflowClient('measurement-source-' + patientId);
  const [source, setSource] = useState<{ text: string; day: string } | null>(null);
  async function show(p: Series['points'][number]) {
    setSource(null);
    const detail = await run<{ text: string }>('continuity/read', { patientId, kind: 'lab', sourceId: p.id });
    if (detail) setSource({ ...detail, day: p.day });
  }
  const before = series.points.filter((p) => p.offset < 0).at(-1);
  const after = series.points.filter((p) => p.offset > 0).at(-1);
  const delta = series.delta;
  return (
    <>
      {!partial &&
        (delta != null && before && after ? (
          <div className="flex flex-wrap gap-4 bg-muted/60 p-3 rounded-lg">
            <div>
              <p className="text-xs">
                {ui('Last before')} · {before.day}
              </p>
              <strong>
                {before.value} {series.unit}
              </strong>
            </div>
            <div>
              <p className="text-xs">
                {ui('Latest after')} · {after.day}
              </p>
              <strong>
                {after.value} {series.unit}
              </strong>
            </div>
            <div>
              <p className="text-xs">{ui('Change')}</p>
              <strong>
                {Number(delta) > 0 ? '+' : ''}
                {delta} {series.unit}
              </strong>
            </div>
          </div>
        ) : (
          <p role="status" className="text-xs">
            {ui('Comparison needs a unit and a unique result on the last date before and after the event.')}
          </p>
        ))}
      {series.unit?.trim() && <Trend series={series} eventDay={eventDay} />}
      {source && (
        <div className="whitespace-pre-wrap break-words rounded p-3 bg-muted">
          <strong>
            {source.day} · {series.name}
          </strong>
          <Button variant="ghost" size="sm" type="button" onClick={() => setSource(null)}>
            {ui('Close')}
          </Button>
          <p>{source.text}</p>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="overflow-auto max-h-64">
        <table className="text-left text-xs w-full">
          <thead className="sticky top-0 bg-background">
            <tr>
              <th>{ui('Date')}</th>
              <th>{ui('Timing')}</th>
              <th>
                {ui('Result')} · {series.unit}
              </th>
              <th>{ui('Reference range')}</th>
              <th>{ui('Source')}</th>
              <th>{ui('Follow-up')}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {series.points.map((p) => (
              <tr key={p.id} className={p.offset === 0 ? 'bg-muted' : ''}>
                <td className="whitespace-nowrap pr-2">{p.day}</td>
                <td>{p.offset === 0 ? ui('Same day') : p.offset < 0 ? ui('Before') : ui('After')}</td>
                <td className="font-semibold">
                  {p.value} {p.flagged && <span className="text-destructive">{ui('Flagged')}</span>}
                </td>
                <td>{p.range ?? '—'}</td>
                <td>
                  <Button type="button" variant="link" size="sm" disabled={busy} onClick={() => show(p)}>
                    {ui('View source')}
                  </Button>
                </td>
                <td>
                  <ResultReviewButton
                    patientId={patientId}
                    patient={patient}
                    source={{ id: p.id, kind: 'lab', day: p.day, label: series.name }}
                    tracked={p.tracked}
                    onReturn={refresh}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Trend({ series, eventDay }: { series: Series; eventDay: string }) {
  const ui = useUiTranslation();
  const points = series.points;
  const values = points.map((p) => Number(p.value));
  const low = Math.min(...values),
    high = Math.max(...values);
  const start = Math.min(0, points[0].offset),
    end = Math.max(0, points[points.length - 1].offset);
  if (points.length < 2 || !Number.isFinite(high - low) || start === end) return null;
  const x = (day: number) => 70 + (354 * (day - start)) / (end - start);
  const y = (v: number) => (high === low ? 56 : 94 - (76 * (v - low)) / (high - low));
  const distinct = new Set(points.map((p) => p.day)).size === points.length;
  return (
    <figure className="mx-auto max-w-xl">
      <svg
        role="img"
        aria-label={series.name + ' · ' + series.unit}
        className="block w-full text-primary bg-muted/20 rounded-lg"
        viewBox="0 0 440 134"
      >
        <g className="fill-muted-foreground" fontSize="12">
          {Array.from(new Set([low, high])).map((v) => (
            <g key={v}>
              <line x1={x(start)} x2={x(end)} y1={y(v)} y2={y(v)} stroke="currentColor" opacity=".15" />
              <text x={60} y={y(v) + 4} textAnchor="end">
                {String(v).length > 8 ? v.toExponential(2) : v}
              </text>
            </g>
          ))}
          <text x={x(start)} y={126}>
            {start === 0 ? eventDay : points[0].day}
          </text>
          <text x={x(end)} y={126} textAnchor="end">
            {end === 0 ? eventDay : points[points.length - 1].day}
          </text>
        </g>
        <line x1={x(0)} x2={x(0)} y1={3} y2={107} stroke="currentColor" strokeDasharray="4 3" opacity=".6" />
        {distinct && (
          <polyline
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            points={points.map((p, i) => x(p.offset) + ',' + y(values[i])).join(' ')}
          />
        )}
        {points.map((p, i) => (
          <circle
            key={p.id}
            cx={x(p.offset)}
            cy={y(values[i])}
            r={3.5}
            className={p.flagged ? 'fill-destructive' : 'fill-primary'}
          >
            <title>
              {p.day} · {p.value} {series.unit}
            </title>
          </circle>
        ))}
      </svg>
      <figcaption className="text-center text-xs text-muted-foreground">
        {ui('Dashed line marks the recorded date.')} {eventDay}
      </figcaption>
    </figure>
  );
}
