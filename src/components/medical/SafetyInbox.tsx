import { useEffect, useRef, useState } from 'react';
import { SafetyDelivery } from './DeliveryReview';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { formatClinicTime } from '@/lib/clinicTime';
import type { SafetyKind, ClinicalSafetyPage } from '@/lib/api/database.types';

type Props = { onOpenPatient?: (id: string) => void };
export function SafetyInbox(props: Props) {
  const ui = useUiTranslation();
  const [open, toggle] = useState(false);
  return (
    <section className="space-y-3 rounded-lg border bg-card p-4">
      <Button type="button" variant="outline" aria-expanded={open} onClick={() => toggle(!open)}>
        {ui('Clinical safety inbox')}
      </Button>
      {open && <SafetyRows {...props} />}
    </section>
  );
}
function SafetyRows({ onOpenPatient }: Props) {
  const ui = useUiTranslation();
  const labels: Record<SafetyKind, string> = {
    delivery: ui('Delivery follow-up'),
    questionnaire:ui('Post-visit questionnaires'),
    abnormal: ui('Abnormal result'),
    result: ui('Result follow-up'),
    expected: ui('Expected result overdue'),
    referral: ui('Missing referral report'),
    report: ui('Unreviewed report'),
    task: ui('Overdue task'),
    correction: ui('Correction follow-up'),
    evidence: ui('Revisit evidence'),
  };
  const [kind, filter] = useState<SafetyKind | ''>('');
  const [overdue, limit] = useState(false);
  const [page, show] = useState<ClinicalSafetyPage | null>(null);
  const [expired, expire] = useState(false);
  const [offset, move] = useState(0);
  const [serial, refresh] = useState(0);
  const { run, error } = useWorkflowClient('safety-inbox');
  const request = useRef(run);
  useEffect(() => {
    request.current = run;
  }, [run]);
  useEffect(() => {
    let active = true;
    function clear() {
      active = false;
      show(null);
      expire(true);
    }
    function hide() {
      if (document.hidden) clear();
    }
    const timer = window.setTimeout(clear, 60000);
    document.addEventListener('visibilitychange', hide);
    expire(false);
    show(null);
    void request
      .current<ClinicalSafetyPage>('continuity/safety-inbox', { kind: kind || undefined, overdue, offset })
      .then((data) => {
        if (active && data) show(data);
      });
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [kind, overdue, offset, serial]);
  const all = Object.values(page?.counts ?? {}).reduce((a, b) => a + b, 0);
  const total = kind ? (page?.counts[kind] ?? 0) : all;
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {ui(
          'Review the source in the chart. Opening it leaves the item pending. Restricted charts are omitted.',
        )}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <select
          className="max-w-full rounded border bg-background p-2 text-sm"
          aria-label={ui('Filter')}
          value={kind}
          onChange={(e) => {
            filter(e.target.value as SafetyKind | '');
            move(0);
          }}
        >
          <option value="">
            {ui('All')} {page && ' · ' + all}
          </option>
          {Object.entries(labels).map(([k, v]) => (
            <option value={k} key={k}>
              {v}
              {page && ' · ' + (page.counts[k as SafetyKind] ?? 0)}
            </option>
          ))}
        </select>
        <label className="text-sm">
          <input
            type="checkbox"
            checked={overdue}
            onChange={(e) => {
              limit(e.target.checked);
              move(0);
            }}
          />{' '}
          {ui('Overdue only')}
        </label>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            move(0);
            refresh((n) => n + 1);
          }}
        >
          {ui('Refresh')}
        </Button>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : expired ? (
        <p role="status">{ui('Snapshot expired. Refresh before relying on it.')}</p>
      ) : !page ? (
        <p role="status">{ui('Loading…')}</p>
      ) : (
        <>
          <p className="text-xs">
            {ui('Checked at')} {formatClinicTime(new Date(page.checked), 'yyyy-MM-dd HH:mm zzz')}
          </p>
          {!page.items.length && <p>{ui('No matching items in these GPTDoc records.')}</p>}
          <ol className="divide-y">
            {page.items.map((item, i) => (
              <li className="flex flex-wrap items-center justify-between gap-2 py-3" key={item.id + i}>
                <div className="min-w-0 text-sm">
                  <strong translate="no">{item.name}</strong> · {labels[item.kind]}
                  <p className="break-words">
                    <span translate="no">{item.kind==='delivery'?(item.label==='bounced'?ui('Bounced'):ui('Failed')):item.kind==='questionnaire'?(item.label==='blocked'?ui('Blocked'):item.due?ui('Awaiting reply'):ui('Flagged')):item.label}</span> ·{' '}
                    <span className={item.overdue ? 'font-semibold text-destructive' : ''}>
                      {item.overdue ? ui('Overdue') : item.due ? ui('Due') : ui('Date')} {item.day}
                    </span>
                  </p>
                </div>
                {onOpenPatient && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onOpenPatient(item.patientId)}
                  >
                    {ui('Open chart')}
                  </Button>
                )}
                {item.kind === 'delivery' && (
                  <SafetyDelivery id={item.id} refresh={() => {
                    move(0);
                    refresh(n => n + 1);
                  }} />
                )}
              </li>
            ))}
          </ol>
          <div className="flex items-center gap-3">
            {offset > 0 && (
              <Button variant="outline" onClick={() => move(offset - 30)}>
                {ui('Previous')}
              </Button>
            )}
            {total > 30 && (
              <span>
                {offset + 1}–{offset + page.items.length} / {total}
              </span>
            )}
            {total > offset + 30 && (
              <Button variant="outline" onClick={() => move(offset + 30)}>
                {ui('Next')}
              </Button>
            )}
          </div>
        </>
      )}
    </>
  );
}
