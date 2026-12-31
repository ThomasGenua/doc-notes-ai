import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useReviewDisclosure } from '@/hooks/useReviewDisclosure';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { formatClinicTime } from '@/lib/clinicTime';
import type { LabComparison, ResultCheckPage, ResultCheckStage } from '@/lib/api/database.types';
import { ResultReviewButton, ResultReviewHost } from './ResultReviewDialog';

type Scope = { patientId?: string; onOpenPatient?: (id: string) => void };
type Filter = { stage: 'all' | ResultCheckStage; flagged: boolean; overdue: boolean; offset: number };
type Row = ResultCheckPage['items'][number];

export function ResultChecks(props: Scope) {
  const ui = useUiTranslation();
  const [open, setOpen] = useReviewDisclosure();
  return (
    <section aria-label={ui('Reconcile labs and reports')} className="rounded-lg border p-4 text-sm">
      <Button
        type="button"
        variant="outline"
        className="h-auto whitespace-normal"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {ui('Reconcile labs and reports')}
      </Button>
      <ResultReviewHost key={props.patientId}>{open && <Queue {...props} />}</ResultReviewHost>
    </section>
  );
}

function Queue({ patientId, onOpenPatient }: Scope) {
  const ui = useUiTranslation();
  const { run, busy, error } = useWorkflowClient(patientId ?? 'result-checks');
  const [filter, setFilter] = useState<Filter>({ stage: 'all', flagged: false, overdue: false, offset: 0 });
  const [page, setPage] = useState<ResultCheckPage | null>(null);
  const [selected, select] = useState('');
  const request = useRef(run);
  useEffect(() => {
    request.current = run;
  }, [run]);
  useEffect(() => {
    let current = true;
    void request
      .current<ResultCheckPage>('continuity/result-checks', {
        ...filter,
        ...(patientId ? { patientId } : {}),
      })
      .then((data) => {
        if (current) setPage(data);
      });
    return () => {
      current = false;
    };
  }, [filter, patientId]);
  function reload(change: Partial<Filter> = {}) {
    setPage(null);
    select('');
    setFilter((previous) => ({ ...previous, ...change }));
  }
  const labels = {
    all: ui('All'),
    changed: ui('Changed lab'),
    untracked: ui('Not on worklist'),
    received: ui('Needs review'),
    reviewed: ui('Communication needed'),
    communicated: ui('Next step needed'),
    follow_up: ui('Follow-up open'),
  };
  const total = Object.values(page?.counts ?? {}).reduce((sum, n) => sum + n, 0);
  const count = (key: Filter['stage']) => (key === 'all' ? total : (page?.counts[key] ?? 0));
  const end = filter.offset + (page?.items.length ?? 0);
  return (
    <div className="mt-3 space-y-3" aria-busy={busy}>
      <p className="text-muted-foreground">
        {ui(
          'Lab flags alone cannot determine urgency. Restricted charts are excluded. Report identity is checked when opened.',
        )}
      </p>
      <fieldset disabled={busy} className="flex flex-wrap items-center gap-3">
        <label>
          {ui('Review stage')}{' '}
          <select
            className="max-w-full rounded border bg-background p-2"
            aria-label={ui('Review stage')}
            value={filter.stage}
            onChange={(e) => reload({ stage: e.target.value as Filter['stage'], offset: 0 })}
          >
            {(Object.keys(labels) as Filter['stage'][]).map((key) => (
              <option value={key} key={key}>
                {labels[key]}
                {page ? ` (${count(key)})` : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={filter.flagged}
            onChange={(e) => reload({ flagged: e.target.checked, offset: 0 })}
          />{' '}
          {ui('Flagged labs only')}
        </label>
        <label>
          <input
            type="checkbox"
            checked={filter.overdue}
            onChange={(e) => reload({ overdue: e.target.checked, offset: 0 })}
          />{' '}
          {ui('Overdue only')}
        </label>
        <Button type="button" variant="outline" size="sm" onClick={() => reload()}>
          {ui('Refresh results')}
        </Button>
      </fieldset>
      {busy && <p role="status">{ui('Loading…')}</p>}
      {error && (
        <p role="alert" lang="en">
          {error}
        </p>
      )}
      {page && (
        <>
          <p role="status" className="text-muted-foreground">
            {formatClinicTime(new Date(page.checked), 'yyyy-MM-dd HH:mm')} ·{' '}
            {page.items.length
              ? `${page.offset + 1}–${end} / ${count(filter.stage)}`
              : ui('No results on this page.')}
          </p>
          <ul className="space-y-2">
            {page.items.map((row) => {
              const patient = [row.name, row.dob].filter(Boolean).join(' · ');
              const active = selected === row.id && row.kind === 'lab';
              return (
                <li key={row.kind + row.id} className="space-y-2 rounded-lg border p-3 break-words">
                  <div className="flex flex-wrap justify-between gap-2">
                    <strong>{patient}</strong>
                    <span
                      className={
                        row.stage === 'changed' || row.overdue
                          ? 'font-semibold text-destructive'
                          : 'font-medium'
                      }
                    >
                      {labels[row.stage]}
                    </span>
                  </div>
                  <p>
                    {row.day} · {row.kind === 'lab' ? ui('Lab result') : ui('Document')} · {row.title}
                    {row.flagged && <strong> · {ui('Flagged')}</strong>}
                  </p>
                  {(row.lastAction || row.due) && (
                    <p className="text-muted-foreground">
                      {row.lastAction && (
                        <span>
                          {ui('Last action')} {row.lastAction}{' '}
                        </span>
                      )}
                      {row.due && (
                        <span className={row.overdue ? 'text-destructive' : ''}>
                          {row.overdue ? ui('Overdue') : ui('Due')} {row.due}
                        </span>
                      )}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <ResultReviewButton
                      patientId={row.patientId}
                      patient={patient}
                      source={{ id: row.id, kind: row.kind, label: row.title, day: row.day }}
                      tracked={row.stage !== 'untracked'}
                      onReturn={() => reload()}
                    />
                    {row.kind === 'lab' && row.stamp && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-expanded={active}
                        onClick={() => select(active ? '' : row.id)}
                      >
                        {ui('Compare prior reading')}
                      </Button>
                    )}
                    {onOpenPatient && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => onOpenPatient(row.patientId)}
                      >
                        {ui('Open chart')}
                      </Button>
                    )}
                  </div>
                  {active && <Comparison row={row} />}
                </li>
              );
            })}
          </ul>
          {(filter.offset > 0 || end < count(filter.stage)) && (
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!filter.offset}
                onClick={() => reload({ offset: Math.max(0, filter.offset - 25) })}
              >
                {ui('Previous page')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={end >= count(filter.stage)}
                onClick={() => reload({ offset: end })}
              >
                {ui('Next page')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Comparison({ row }: { row: Row }) {
  const ui = useUiTranslation();
  const { run, error, busy } = useWorkflowClient(row.id);
  const [data, setData] = useState<LabComparison | null>(null);
  const request = useRef(run);
  useEffect(() => {
    let current = true;
    void request
      .current<LabComparison>('continuity/result-comparison', {
        patientId: row.patientId,
        sourceId: row.id,
        stamp: row.stamp,
      })
      .then((result) => {
        if (current) setData(result);
      });
    return () => {
      current = false;
    };
  }, [row]);
  function reading(day: string, value: string | null, range: string | null, flag: boolean | null) {
    return (
      <p>
        {day} ·{' '}
        <strong>
          {value ?? '—'} {data?.unit}
        </strong>
        {range && (
          <>
            {' '}
            · {ui('Reference range')} {range}
          </>
        )}
        {flag && <> · {ui('Flagged')}</>}
      </p>
    );
  }
  return (
    <div className="rounded-md bg-muted p-3 space-y-1" aria-live="polite">
      {busy && <p>{ui('Loading…')}</p>}
      {error && (
        <p role="alert">
          {error === 'Refresh the result list and review the current reading.' ? (
            ui('Refresh the result list and review the current reading.')
          ) : (
            <span lang="en">{error}</span>
          )}
        </p>
      )}
      {data && (
        <>
          {reading(data.day, data.value, data.range, row.flagged)}
          {data.ambiguous ? (
            <p>{ui('Multiple readings on the same date. Review the original results.')}</p>
          ) : !data.previous ? (
            <p>{ui('No earlier reading with the same test name and unit.')}</p>
          ) : (
            <>
              {reading(data.previous, data.previousValue, data.previousRange, data.previousFlagged)}
              <p>
                {data.delta === null ? (
                  ui('Numeric change unavailable.')
                ) : (
                  <>
                    {ui('Change from prior reading')} · {data.delta} {data.unit}
                  </>
                )}
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
