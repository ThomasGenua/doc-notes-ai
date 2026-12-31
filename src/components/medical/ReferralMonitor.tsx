import { ReferralReports } from './ReferralReports';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { ReferralOutcome, ReferralQueue } from '@/lib/api/database.types';
import { formatClinicTime } from '@/lib/clinicTime';
import { useWorkflowClient } from '@/lib/connectedWorkflows';

type Referral = ReferralQueue['items'][number];
type Filter = 'all' | 'due' | 'urgent' | 'review' | 'exception' | 'documents';

export function ReferralMonitor({
  onOpenPatient,
  onReportChange,
}: {
  onOpenPatient?: (id: string) => void;
  onReportChange?: () => void;
}) {
  const ui = useUiTranslation();
  const { run, busy, error } = useWorkflowClient('referral-queue');
  const [page, setPage] = useState<ReferralQueue | null>(null);
  const [query, setQuery] = useState<{ filter: Filter; offset: number }>({ filter: 'all', offset: 0 });
  const [selected, select] = useState('');
  const [saved, setSaved] = useState('');
  const request = useRef(run);
  useEffect(() => {
    request.current = run;
  }, [run]);
  useEffect(() => {
    let active = true;
    setPage(null);
    select('');
    void request.current<ReferralQueue>('continuity/referral-queue', query).then((data) => {
      if (active) setPage(data);
    });
    return () => {
      active = false;
    };
  }, [query]);
  const filters = {
    all: ui('All'),
    due: ui('Due today or overdue'),
    urgent: ui('Urgent and STAT'),
    documents: ui('Charts with new documents'),
    review: ui('Report ready for review'),
    exception: ui('Open exceptions'),
  };
  const stages = {
    send: ui('Not sent'),
    receipt: ui('Awaiting receipt'),
    booking: ui('Awaiting booking'),
    booked: ui('Booked'),
    report: ui('Awaiting report'),
    exception: ui('Open exceptions'),
    review: ui('Report ready for review'),
  };
  function load(filter: Filter, offset = 0) {
    setSaved('');
    setQuery({ filter, offset });
  }
  async function record(r: Referral, outcome: ReferralOutcome, next: string) {
    const result = await run<{ saved: boolean }>('continuity/referral-check', {
      patientId: r.patientId,
      referralId: r.id,
      snapshot: r.snapshot,
      confirmed: true,
      outcome,
      next,
    });
    select('');
    if (result?.saved) {
      setSaved(ui('Check recorded'));
      setQuery({ ...query });
    } else setPage(null);
  }
  return (
    <section className="space-y-3 text-sm" aria-busy={busy}>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(filters) as Filter[]).map((f) => (
          <Button
            type="button"
            size="sm"
            key={f}
            aria-pressed={query.filter === f}
            variant={query.filter === f ? 'default' : 'outline'}
            disabled={busy}
            onClick={() => load(f)}
          >
            {filters[f]}
          </Button>
        ))}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => load(query.filter, query.offset)}
        >
          {ui('Refresh referral follow-up')}
        </Button>
      </div>
      {saved && <p role="status">{saved}</p>}
      {busy && <p role="status">{ui('Checking referral follow-up…')}</p>}
      {error && <p role="alert">{error}</p>}
      {page && (
        <>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            <span>
              {ui('Matching referrals')} · {page.total}
            </span>
            <span>
              {ui('Overdue across all referrals')} · {page.overdue}
            </span>
          </p>
          <ul className="divide-y">
            {page.items.map((r) => (
              <li key={r.id} className="py-3 space-y-2">
                <div className="flex flex-wrap gap-2 items-center">
                  <div className="flex-1 min-w-44 break-words">
                    <strong>{r.name}</strong> · {r.specialist} {r.specialty}
                    <div className="flex gap-2 flex-wrap items-center text-xs mt-1">
                      <span className="bg-muted rounded-md px-2 py-1">{stages[r.stage]}</span>
                      <span className="uppercase">{r.urgency}</span>
                      <span className={r.due < page.today ? 'text-destructive font-semibold' : ''}>
                        {ui('Due')} {r.due}
                      </span>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    type="button"
                    variant="outline"
                    aria-expanded={selected === r.id}
                    disabled={busy}
                    onClick={() => select(selected === r.id ? '' : r.id)}
                  >
                    {ui('Review follow-up')}
                  </Button>
                  {onOpenPatient && (
                    <Button size="sm" type="button" variant="link" onClick={() => onOpenPatient(r.patientId)}>
                      {ui('Open the chart')}
                    </Button>
                  )}
                </div>
                {selected === r.id && (
                  <div className="space-y-3">
                    <CheckDetails row={r} page={page} busy={busy} record={record} />
                    <ReferralReports
                      key={r.snapshot}
                      row={r}
                      today={page.today}
                      onSaved={(closed) => {
                        onReportChange?.();
                        setSaved(
                          closed
                            ? ui('Referral closed. Result follow-up is unchanged.')
                            : ui('Report linked and awaiting clinical review.'),
                        );
                        setQuery({ filter: 'review', offset: 0 });
                      }}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
          {(page.offset > 0 || page.total > 25) && (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || page.offset === 0}
                onClick={() => load(query.filter, Math.max(0, page.offset - 25))}
              >
                {ui('Previous')}
              </Button>
              {page.items.length > 0 && (
                <span>
                  {page.offset + 1}–{page.offset + page.items.length} / {page.total}
                </span>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || page.offset + 25 >= page.total}
                onClick={() => load(query.filter, page.offset + 25)}
              >
                {ui('Next')}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function CheckDetails({
  row: r,
  page,
  busy,
  record,
}: {
  row: Referral;
  page: ReferralQueue;
  busy: boolean;
  record: (row: Referral, outcome: ReferralOutcome, next: string) => void;
}) {
  const ui = useUiTranslation();
  const [next, setNext] = useState('');
  const [outcome, setOutcome] = useState<ReferralOutcome | ''>('');
  const [confirmed, confirm] = useState(false);
  const outcomes = {
    no_answer: ui('No answer'),
    waiting: ui('Still waiting'),
    information_requested: ui('More information requested'),
    escalated: ui('Escalated'),
  };
  const dates = [
    [ui('Created'), r.created],
    [ui('Sent'), r.sent],
    [ui('Receipt confirmed'), r.receipt],
    [ui('Booked'), r.booked],
    [ui('Report received'), r.received],
    [ui('Original deadline'), r.deadline],
    [ui('Next check'), r.next],
  ];
  return (
    <div className="rounded-lg bg-muted/40 p-3 space-y-3">
      <dl className="flex flex-wrap gap-4">
        {dates.map(
          ([label, value]) =>
            value && (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
      </dl>
      {r.history.length > 0 && (
        <ol className="text-xs space-y-1">
          {r.history.map((h) => (
            <li key={h.revision}>
              {formatClinicTime(new Date(h.at), 'yyyy-MM-dd HH:mm')} · {outcomes[h.outcome]} ·{' '}
              {ui('Next check')} {h.next}
            </li>
          ))}
        </ol>
      )}
      {r.stage !== 'review' && (
        <fieldset disabled={busy} className="space-y-2">
          <legend className="font-semibold">{ui('Record a check')}</legend>
          <p className="text-muted-foreground text-xs">
            {ui('A check never postpones the deadline or contacts the specialist.')}
          </p>
          <div className="flex flex-wrap gap-3 items-end">
            <label className="grid gap-1">
              {ui('Outcome')}
              <select
                className="border rounded bg-background p-2"
                value={outcome}
                onChange={(e) => {
                  setOutcome(e.target.value as ReferralOutcome);
                  confirm(false);
                }}
              >
                <option value="">—</option>
                {Object.entries(outcomes).map(([key, text]) => (
                  <option key={key} value={key}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              {ui('Next check')}
              <input
                className="border rounded bg-background p-2"
                type="date"
                min={page.today}
                max={page.latest}
                value={next}
                onChange={(e) => {
                  setNext(e.target.value);
                  confirm(false);
                }}
              />
            </label>
          </div>
          <label className="flex gap-2 items-center">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={!outcome || !next}
              onChange={(e) => confirm(e.target.checked)}
            />
            {ui('I confirmed this follow-up')}
          </label>
          <Button
            type="button"
            size="sm"
            disabled={!confirmed || !outcome || next < page.today || next > page.latest}
            onClick={() => outcome && record(r, outcome, next)}
          >
            {ui('Save check')}
          </Button>
        </fieldset>
      )}
    </div>
  );
}
