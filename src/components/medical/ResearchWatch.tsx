import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { pubmedWatchQuery } from '@/lib/researchWorkbench';
import type { QuestionEntry } from '@/lib/researchNotebook';
import type { ResearchWatchStatus, ResearchWatchUpdate } from '@/lib/api/database.types';

export function QuestionWatch({
  entry,
  onChange,
}: {
  entry: QuestionEntry;
  onChange: (w: ResearchWatchStatus | null) => void;
}) {
  const ui = useUiTranslation(),
    client = useWorkflowClient('watch:' + entry.id);
  const [approved, setApproved] = useState(''),
    watch = entry.watch,
    query = pubmedWatchQuery(entry.content.question);
  if (entry.content.archived || !query) return null;
  return (
    <div className="space-y-2">
      {watch ? (
        <>
          <p role="status">
            {ui('Following since {day} (UTC)', { day: watch.start_day })} ·{' '}
            {watch.checked_through
              ? ui('Checked through {day}', { day: watch.checked_through })
              : ui('First check pending.')}
          </p>
          <details>
            <summary>{ui('Query sent to PubMed')}</summary>
            <pre className="whitespace-pre-wrap break-words" translate="no">
              {watch.query}
            </pre>
          </details>
          {watch.state === 'too_broad' && (
            <p role="alert">
              {ui('Watch paused: too many matches. Unfollow, then save and follow a narrower question.')}
            </p>
          )}
          {watch.state === 'retrying' && (
            <p role="status">{ui('PubMed check delayed. It will retry without skipping this period.')}</p>
          )}
          <Button
            variant="outline"
            disabled={client.busy}
            onClick={async () => {
              if (
                await client.run('research-watch/unfollow', { id: entry.id, generation: watch.generation })
              ) {
                setApproved('');
                onChange(null);
              }
            }}
          >
            {ui('Unfollow question')}
          </Button>
          <p>{ui('Unfollowing also removes this question’s inbox updates. The saved question stays.')}</p>
        </>
      ) : (
        <>
          <p>{ui('Query sent to PubMed')}</p>
          <pre className="whitespace-pre-wrap break-words" translate="no">
            {query}
          </pre>
          <label className="block">
            <input
              type="checkbox"
              checked={approved === query}
              onChange={(e) => setApproved(e.target.checked ? query : '')}
              disabled={client.busy}
            />{' '}
            {ui(
              'Allow repeated PubMed checks for this exact patient-free query. Updates appear only in my research inbox.',
            )}
          </label>
          <Button
            variant="outline"
            disabled={client.busy || approved !== query}
            onClick={async () => {
              const r = await client.run<ResearchWatchStatus>('research-watch/follow', {
                id: entry.id,
                query,
                confirmed: true,
                noPatientData: true,
              });
              if (r) {
                setApproved('');
                onChange(r);
              }
            }}
          >
            {ui('Follow this question')}
          </Button>
        </>
      )}
      {client.error && (
        <p role="alert" lang="en">
          {client.error}
        </p>
      )}
    </div>
  );
}

type WatchSummary = {
  generation: string;
  query: string;
  name: string;
  checked_through: string | null;
  behind: boolean;
  unread: number;
};
export function ResearchWatchInbox() {
  const ui = useUiTranslation(),
    client = useWorkflowClient('research-watch-inbox');
  const [watches, setWatches] = useState<WatchSummary[]>([]),
    [selected, setSelected] = useState('');
  const [items, setItems] = useState<ResearchWatchUpdate[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [loaded, setLoaded] = useState(false);
  async function load(next?: string) {
    const r = await client.run<{
      items: ResearchWatchUpdate[];
      nextCursor: string | null;
      watches?: WatchSummary[];
    }>('research-watch/list', next ? { cursor: next } : {});
    if (r) {
      setWatches(r.watches ?? []);
      if (!r.watches?.some((w) => w.generation === selected)) setSelected('');
      setItems((old) =>
        next ? [...old, ...r.items.filter((row) => !old.some((o) => o.id === row.id))] : r.items,
      );
      setCursor(r.nextCursor);
      setLoaded(true);
    }
  }
  const initial = useRef(load);
  useEffect(() => {
    void initial.current();
  }, []);
  return (
    <section className="rounded border p-3 space-y-3" aria-label={ui('Followed-question updates')}>
      <h3 className="font-semibold">{ui('Followed-question updates')}</h3>
      <p>
        {ui(
          'Matches are not clinical recommendations. Newly added to PubMed does not necessarily mean newly published.',
        )}
      </p>
      <Button variant="outline" disabled={client.busy} onClick={() => void load()}>
        {ui('Refresh question updates')}
      </Button>
      {client.busy && <p role="status">{ui('Checking for updates…')}</p>}
      {!!watches.length && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" aria-pressed={!selected} onClick={() => setSelected('')}>
            {ui('All questions')}
          </Button>
          {watches.map((w) => (
            <Button
              key={w.generation}
              variant={selected === w.generation ? 'default' : 'outline'}
              aria-pressed={selected === w.generation}
              onClick={() => setSelected(w.generation)}
            >
              <span translate="no">{w.name}</span> · {ui('Unread')} {w.unread}{' '}
              {w.behind && <> · {ui('Check watch status')}</>}
            </Button>
          ))}
        </div>
      )}
      {selected && !items.some((i) => i.generation === selected) && (
        <p>{ui('No matches in loaded updates.')}</p>
      )}
      {loaded && !items.length && (
        <p>
          {ui(
            'No updates yet. Follow a saved question to watch for matching papers and publication notices.',
          )}
        </p>
      )}
      {(['notice', 'new'] as const).map((kind) => {
        const rows = items.filter((r) => r.kind === kind && (!selected || r.generation === selected));
        return (
          rows.length > 0 && (
            <div className="space-y-2" key={kind}>
              <h4 className="font-semibold">
                {ui(kind === 'new' ? 'New PubMed records' : 'Corrections, retractions and other notices')}
              </h4>
              {rows.map((r) => (
                <article key={r.id} className="rounded border p-2 break-words">
                  <p translate="no">{r.question_name}</p>
                  <a
                    href={`https://pubmed.ncbi.nlm.nih.gov/${r.pmid}/`}
                    target="_blank"
                    rel="noopener noreferrer"
                    referrerPolicy="no-referrer"
                    className="underline"
                    translate="no"
                  >
                    {r.title} · {ui('PMID')} {r.pmid}
                  </a>
                  <p>{ui('Detected {date}', { date: new Date(r.detected_at).toLocaleDateString() })}</p>
                  <details>
                    <summary>{ui('Why this matched')}</summary>
                    <pre className="whitespace-pre-wrap break-words" translate="no">
                      {r.query}
                    </pre>
                  </details>
                  {r.notices.map((n, i) => (
                    <p key={i} translate="no">
                      {n}
                    </p>
                  ))}
                  {r.read_at ? (
                    <p>{ui('Read')}</p>
                  ) : (
                    <Button
                      variant="outline"
                      disabled={client.busy}
                      onClick={async () => {
                        const result = await client.run<{ read_at: string }>('research-watch/mark-read', {
                          id: r.id,
                        });
                        if (result) {
                          setItems((old) =>
                            old.map((item) =>
                              item.id === r.id ? { ...item, read_at: result.read_at } : item,
                            ),
                          );
                          setWatches((old) =>
                            old.map((w) =>
                              w.generation === r.generation ? { ...w, unread: Math.max(0, w.unread - 1) } : w,
                            ),
                          );
                        }
                      }}
                    >
                      {ui('Mark as read')}
                    </Button>
                  )}
                </article>
              ))}
            </div>
          )
        );
      })}
      {cursor && (
        <Button variant="outline" disabled={client.busy} onClick={() => void load(cursor)}>
          {ui('Load older updates')}
        </Button>
      )}
      {client.error && (
        <p role="alert" lang="en">
          {client.error}
        </p>
      )}
    </section>
  );
}
