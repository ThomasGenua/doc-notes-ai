import { useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { formatCents } from '@/lib/ohip';
import type { OntarioCorrections, DenialSummary } from '@/lib/api/database.types';
import { OhipVisit } from './OhipVisit';

type View = keyof OntarioCorrections['counts'];
type Props = { practiceId: string; done: () => void; denials?: DenialSummary[] };
export function OhipCorrections({ practiceId, done, denials }: Props) {
  const ui = useUiTranslation();
  const client = useWorkflowClient(practiceId);
  const [data, set] = useState<OntarioCorrections | null>(null);
  const [view, choose] = useState<View>('open');
  const [date, select] = useState('');
  const [offset, page] = useState(0);
  const labels = {
    open: ui('Needs correction'),
    waiting: ui('Resubmitted'),
    resolved: ui('Correction reported'),
    filing: ui('Initial filing'),
  };
  async function show(which: View, day = '', start = 0) {
    set(null);
    choose(which);
    select(day);
    page(start);
    set(
      await client.run<OntarioCorrections>('ohip/corrections', {
        practiceId,
        view: which,
        offset: start,
        ...(day === 'unknown' ? { missing: true } : day ? { date: day } : {}),
      }),
    );
  }
  return (
    <details
      className="rounded-lg border p-3"
      onToggle={(e) => {
        if (e.currentTarget !== e.target) return;
        if (e.currentTarget.open) void show('open');
        else {
          client.invalidate();
          set(null);
        }
      }}
    >
      <summary className="cursor-pointer font-semibold">
        <CalendarDays className="mr-2 inline size-4" />
        {ui('Corrections and filing calendar')}
      </summary>
      {client.error && <p role="alert">{client.error}</p>}
      {client.busy && <p role="status">{ui('Loading…')}</p>}
      {data && (
        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {(Object.keys(labels) as View[]).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={view === k}
                onClick={() => show(k)}
                className="rounded-lg border px-3 py-2 text-left aria-pressed:border-primary aria-pressed:bg-primary/5"
              >
                <span className="block text-xs">{labels[k]}</span>
                <strong className="text-xl tabular-nums">{data.counts[k]}</strong>
              </button>
            ))}
          </div>
          {(view === 'open' || view === 'filing') && (
            <>
              <p className="text-xs text-muted-foreground">
                {ui('Toronto deadlines from configured rules. Unbilled visits have no estimate.')}
              </p>
              <div className="flex max-h-48 flex-wrap items-start gap-2 overflow-auto">
                <Button size="sm" variant={date ? 'outline' : 'default'} onClick={() => show(view)}>
                  {ui('All dates')}
                </Button>
                {data.calendar.map((d) => (
                  <button
                    key={d.date}
                    type="button"
                    aria-pressed={date === d.date}
                    onClick={() => show(view, d.date)}
                    className="rounded-md border px-3 py-2 text-left text-xs aria-pressed:border-primary aria-pressed:bg-primary/5"
                  >
                    <strong className={d.date < data.today ? 'text-destructive' : ''}>
                      {d.date}
                      {d.date < data.today ? ' · ' + ui('Overdue') : ''}
                    </strong>
                    <span className="block tabular-nums">
                      {d.count} · {formatCents(d.amount)}
                    </span>
                  </button>
                ))}
                {data.missing > 0 && (
                  <Button
                    size="sm"
                    variant={date === 'unknown' ? 'default' : 'outline'}
                    onClick={() => show(view, 'unknown')}
                  >
                    {ui('No verified deadline')} · {data.missing}
                  </Button>
                )}
              </div>
            </>
          )}
          {view === 'resolved' && (
            <p className="text-xs">{ui('Accepted corrections may still have a payment difference.')}</p>
          )}
          {data.items.length === 0 && <p role="status">{ui('No matching visits')}</p>}
          {data.items.map((row) => (
            <details className="rounded-md border px-3 py-2" key={row.noteId}>
              <summary className="cursor-pointer">
                <strong>{row.patient}</strong> · {row.day}
                {row.due && (
                  <span className={row.due < data.today ? 'text-destructive' : ''}>
                    {' '}
                    · {ui('Due')} {row.due}
                  </span>
                )}
                <span className="block text-xs tabular-nums text-muted-foreground">
                  {view === 'resolved' ? ui('Payments recorded') : labels[view]} ·{' '}
                  {view === 'filing' && !row.local
                    ? '—'
                    : formatCents(view === 'resolved' ? row.paid : row.amount)}
                </span>
              </summary>
              <div className="mt-2 space-y-2">
                {row.history.map((line, i) => (
                  <p className="break-words text-xs" key={i}>
                    <strong>{line.current ? ui('Rejected') : ui('Previous rejection')}</strong> · {line.day} ·{' '}
                    {line.file} · {line.fee} · {line.reason} · {formatCents(line.amount)}
                  </p>
                ))}
                <OhipVisit
                  practiceId={practiceId}
                  row={{ ...row, accountId: null }}
                  denials={denials}
                  done={done}
                  onHold={done}
                >
                  {null}
                </OhipVisit>
              </div>
            </details>
          ))}
          {data.total > 25 && (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={!offset}
                onClick={() => show(view, date, offset - 25)}
              >
                {ui('Previous')}
              </Button>
              <span>
                {offset + 1}–{offset + data.items.length} / {data.total}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={offset + 25 >= data.total}
                onClick={() => show(view, date, offset + 25)}
              >
                {ui('Next')}
              </Button>
            </div>
          )}
        </div>
      )}
    </details>
  );
}
