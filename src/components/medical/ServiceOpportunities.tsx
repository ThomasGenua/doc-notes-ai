import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useReviewDisclosure } from '@/hooks/useReviewDisclosure';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type { ServiceDecision, ServiceEvidence, VisitAccountRow } from '@/lib/api/database.types';
import { useWorkflowClient } from '@/lib/connectedWorkflows';

type Props = {
  rows: VisitAccountRow[];
  practiceId: string;
  open: (note: string) => void;
  dollars: (amount: number) => string;
  refresh: () => void;
};
type Target = { noteId: string; snapshot: string; practiceId: string };

export function ServiceOpportunities(props: Props) {
  const ui = useUiTranslation();
  const [show, toggle] = useReviewDisclosure();
  const rows = props.rows.filter((r) => r.noteId && r.serviceReview);
  if (!rows.length) return null;
  const pending = rows.reduce((n, r) => n + (r.missingServices?.length ?? 0), 0);
  const reviewed = rows.reduce((n, r) => n + (r.serviceReview?.reviewed ?? 0), 0);
  return (
    <section className="rounded-xl border p-3 space-y-3 text-sm">
      <div className="flex items-center flex-wrap gap-3">
        <Button variant="outline" type="button" size="sm" aria-expanded={show} onClick={() => toggle(!show)}>
          {ui('Review fee opportunities')}
        </Button>
        <span className="font-medium">
          {ui('Pending')} · {pending}
        </span>
        <span className="text-muted-foreground">
          {ui('Reviewed')} · {reviewed}
        </span>
      </div>
      {show && <Opportunities {...props} rows={rows} initial={pending ? 'pending' : 'reviewed'} />}
    </section>
  );
}

function Opportunities({
  rows,
  open,
  dollars,
  practiceId,
  refresh,
  initial,
}: Props & { initial: 'pending' | 'reviewed' }) {
  const ui = useUiTranslation();
  const [filter, choose] = useState<'pending' | 'reviewed'>(initial);
  const [selected, select] = useState('');
  const visible = rows
    .filter((r) => (filter === 'pending' ? r.missingServices?.length : r.serviceReview?.reviewed))
    .sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || a.day.localeCompare(b.day));
  return (
    <>
      <p className="text-xs text-muted-foreground">
        {ui('Clinic phrases matched the signed chart. Verify eligibility and fee rules before billing.')}
      </p>
      <div className="flex flex-wrap gap-2">
        {(['pending', 'reviewed'] as const).map((f) => (
          <Button
            key={f}
            type="button"
            size="sm"
            aria-pressed={filter === f}
            variant={filter === f ? 'default' : 'outline'}
            onClick={() => {
              choose(f);
              select('');
            }}
          >
            {f === 'pending' ? ui('Pending') : ui('Reviewed')}
          </Button>
        ))}
      </div>
      <ul className="divide-y max-h-[32rem] overflow-auto">
        {visible.map((row) => {
          const target = { noteId: row.noteId!, snapshot: row.serviceReview!.snapshot, practiceId };
          return (
            <li key={target.noteId} className="space-y-2 py-2">
              <div className="flex items-center flex-wrap gap-2">
                <div className="min-w-40 flex-1">
                  <strong>{row.patient}</strong> · {row.day}
                  <p className="text-xs text-muted-foreground">
                    {row.local === 'ready'
                      ? ui('Ready for review')
                      : row.local
                        ? ui('Draft')
                        : ui('Unbilled visit')}{' '}
                    ·{' '}
                    {filter === 'pending'
                      ? row.missingServices?.map((s) => s.code).join(', ')
                      : row.serviceReview?.reviewed}
                    {row.daysLeft != null && (
                      <>
                        {' '}
                        · {ui('Days left')} {row.daysLeft}
                      </>
                    )}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  aria-expanded={target.noteId === selected}
                  onClick={() => select(target.noteId === selected ? '' : target.noteId)}
                >
                  {ui('Check the evidence')}
                </Button>
                <Button variant="link" size="sm" type="button" onClick={() => open(target.noteId)}>
                  {ui('Open visit')}
                </Button>
              </div>
              {target.noteId === selected && (
                <Evidence
                  key={target.snapshot}
                  target={target}
                  reviewed={filter === 'reviewed'}
                  dollars={dollars}
                  refresh={refresh}
                />
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Evidence({
  target,
  reviewed,
  dollars,
  refresh,
}: Pick<Props, 'dollars' | 'refresh'> & { target: Target; reviewed: boolean }) {
  const ui = useUiTranslation();
  const { run, error, busy } = useWorkflowClient('service-evidence-' + target.noteId);
  const [data, setData] = useState<ServiceEvidence | null>(null);
  const request = useRef(run);
  useEffect(() => {
    request.current = run;
  }, [run]);
  const { practiceId, noteId, snapshot } = target;
  useEffect(() => {
    let active = true;
    void request
      .current<ServiceEvidence>('ohip/service-evidence', { practiceId, noteId, snapshot })
      .then((result) => {
        if (active) setData(result);
      });
    return () => {
      active = false;
    };
  }, [practiceId, noteId, snapshot]);
  async function save(code: string, decision: ServiceDecision | 'restore') {
    const result = await run<{ saved: boolean }>('ohip/review-service', {
      ...target,
      code,
      decision,
      confirmed: true,
    });
    setData(null);
    if (result?.saved) refresh();
  }
  return (
    <div className="bg-muted/40 p-3 rounded-lg space-y-3">
      {error && (
        <p role="alert">
          {error}{' '}
          <Button type="button" variant="link" size="sm" onClick={refresh}>
            {ui('Review visits')}
          </Button>
        </p>
      )}
      {busy && <p role="status">{ui('Loading…')}</p>}
      {data && (
        <>
          <p className="text-xs">
            {ui('Source')} · {data.source}
          </p>
          {data.matches
            .filter((m) => Boolean(m.decision) === reviewed)
            .map((m) => (
              <ServiceMatch key={m.code} match={m} disabled={busy} dollars={dollars} save={save} />
            ))}
        </>
      )}
    </div>
  );
}

function ServiceMatch({
  match: m,
  disabled,
  dollars,
  save,
}: Pick<Props, 'dollars'> & {
  match: ServiceEvidence['matches'][number];
  disabled: boolean;
  save: (code: string, decision: ServiceDecision | 'restore') => void;
}) {
  const ui = useUiTranslation();
  const [reason, setReason] = useState<ServiceDecision | ''>('');
  const [confirmed, confirm] = useState(false);
  const reasons = {
    included: ui('Included in another fee'),
    unsupported: ui('Insufficient documentation'),
    inapplicable: ui('Does not apply'),
  };
  const decision = m.decision ? 'restore' : reason;
  return (
    <fieldset className="space-y-2 min-w-0" disabled={disabled}>
      <legend className="font-semibold">
        {m.code} · {m.description} {m.unitCents != null && ' · ' + dollars(m.unitCents)}
      </legend>
      <blockquote className="break-words border-l-2 border-primary pl-3">{m.quote}</blockquote>
      {m.requirements.length > 0 && (
        <ul className="list-disc pl-5">
          {m.requirements.map((text, i) => (
            <li key={i}>{text}</li>
          ))}
        </ul>
      )}
      {m.decision ? (
        <p>
          {ui('Reviewed')} · {reasons[m.decision]}
        </p>
      ) : (
        <label className="grid gap-1">
          {ui('Reason to dismiss')}
          <select
            className="bg-background rounded border p-2 min-w-0 max-w-full"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value as ServiceDecision);
              confirm(false);
            }}
          >
            <option value="">—</option>
            {Object.entries(reasons).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex gap-2 items-center">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={!decision}
            onChange={(e) => confirm(e.target.checked)}
          />
          {ui('Record this decision without changing the claim')}
        </label>
        <Button
          type="button"
          size="sm"
          disabled={!decision || !confirmed}
          onClick={() => decision && save(m.code, decision)}
        >
          {m.decision ? ui('Restore for review') : ui('Dismiss suggestion')}
        </Button>
      </div>
    </fieldset>
  );
}
