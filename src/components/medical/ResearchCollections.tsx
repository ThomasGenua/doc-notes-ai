import { useState } from 'react';
import { BookMarked, Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import type { ReadingEntry, ResearchCollection } from '@/lib/api/database.types';
import { addCitations, citationUrl, type LiteratureSource } from '@/lib/literatureReview';

export function ResearchCollections({
  scope,
  sources,
  busy,
  open,
}: {
  scope: string;
  sources: LiteratureSource[];
  busy: boolean;
  open: (entries: ReadingEntry[]) => void;
}) {
  const ui = useUiTranslation();
  const client = useWorkflowClient('reading:' + scope);
  const [lists, setLists] = useState<ResearchCollection[] | null>(null);
  const [id, select] = useState('');
  const [title, setTitle] = useState('');
  const [approved, approve] = useState(false);
  const [picked, choose] = useState<string[]>([]);
  const [term, search] = useState('');
  const [filter, setFilter] = useState('all');
  const [deleting, setDeleting] = useState(false);
  const list = lists?.find((l) => l.id === id);
  const entries = list?.entries ?? [];
  const merged = addCitations(entries, sources);
  const changed = merged.filter((e) => !entries.includes(e)).length;
  const visible = entries.filter(
    (e) =>
      (filter === 'all' || (filter === 'unread' ? !e.read : e.starred)) &&
      (e.title + ' ' + e.pmid).toLowerCase().includes(term.trim().toLowerCase()),
  );

  function reset(next?: ResearchCollection) {
    select(next?.id ?? '');
    setTitle(next?.title ?? '');
    approve(false);
    choose([]);
    search('');
    setFilter('all');
    setDeleting(false);
  }
  async function reload() {
    const result = await client.run<{ items: ResearchCollection[] }>('research-deep/collection-list', {});
    if (!result) return;
    setLists(result.items);
    reset(result.items.find((l) => l.id === id) ?? result.items[0]);
  }
  async function save(next: ReadingEntry[], rename = false) {
    const name = rename ? title.trim() : list?.title;
    if (!name || (rename && !approved) || !next.length || next.length > 100) return;
    const result = await client.run<{ id: string; version: number }>('research-deep/collection-save', {
      id: list?.id ?? crypto.randomUUID(),
      title: name,
      entries: next,
      noPatientData: true,
      expectedVersion: list?.version ?? 0,
      mutationId: crypto.randomUUID(),
    });
    if (!result) return;
    const updated = { ...result, title: name, entries: next, updated_at: new Date().toISOString() };
    setLists([updated, ...(lists ?? []).filter((l) => l.id !== result.id)]);
    if (rename) reset(updated);
    else choose(picked.filter((p) => next.some((e) => e.pmid === p)));
  }
  async function remove() {
    if (!list || !deleting) return;
    if (
      await client.run('research-deep/collection-delete', {
        id: list.id,
        expectedVersion: list.version,
        confirmed: true,
      })
    ) {
      setLists((lists ?? []).filter((l) => l.id !== id));
      reset();
    }
  }
  return (
    <details
      className="rounded-lg border p-3 text-sm"
      onToggle={(e) => {
        if (e.currentTarget.open && !lists && !client.busy) void reload();
      }}
    >
      <summary className="cursor-pointer font-medium">
        <BookMarked className="mr-2 inline size-4" />
        {ui('Private reading lists')}
      </summary>
      <fieldset className="mt-3 space-y-3" disabled={busy || client.busy} aria-busy={client.busy}>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="min-w-0 max-w-full flex-1 rounded border bg-background p-2"
            aria-label={ui('Private reading lists')}
            value={id}
            onChange={(e) => reset(lists?.find((l) => l.id === e.target.value))}
          >
            <option value="">{ui('New reading list')}</option>
            {lists?.map((l) => (
              <option key={l.id} value={l.id}>
                {l.title} ({l.entries.length})
              </option>
            ))}
          </select>
          <Button type="button" size="sm" variant="outline" onClick={reload}>
            {ui('Reload')}
          </Button>
        </div>
        {client.error && <p role="alert">{client.error}</p>}
        {lists && (
          <>
            <Input
              value={title}
              aria-label={ui('Title')}
              maxLength={100}
              placeholder={ui('Title')}
              onChange={(e) => {
                setTitle(e.target.value);
                approve(false);
              }}
            />
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" checked={approved} onChange={(e) => approve(e.target.checked)} />
              {ui('This list contains public references only and no patient details.')}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={
                  !approved ||
                  title.trim().length < 2 ||
                  !merged.length ||
                  merged.length > 100 ||
                  (!changed && title.trim() === list?.title)
                }
                onClick={() => save(merged, true)}
              >
                {ui('Save list with selected sources')} ({changed})
              </Button>
              <span className="text-xs text-muted-foreground">{merged.length} / 100</span>
            </div>
          </>
        )}
        {list && (
          <>
            <div className="flex flex-wrap gap-2">
              <Input
                type="search"
                value={term}
                aria-label={ui('Search')}
                placeholder={ui('Search')}
                onChange={(e) => search(e.target.value)}
                className="min-w-32 flex-1"
              />
              {['all', 'unread', 'star'].map((k) => (
                <Button
                  type="button"
                  size="sm"
                  key={k}
                  variant={filter === k ? 'secondary' : 'outline'}
                  aria-pressed={filter === k}
                  onClick={() => setFilter(k)}
                >
                  {k === 'all' ? ui('All') : k === 'unread' ? ui('Unread') : ui('Starred')}
                </Button>
              ))}
            </div>
            <ul className="max-h-72 divide-y overflow-auto">
              {visible.map((e) => {
                const edit = (patch: Partial<ReadingEntry>) =>
                  save(entries.map((item) => (item === e ? { ...e, ...patch } : item)));
                return (
                  <li key={e.pmid} className="flex flex-wrap items-center gap-2 py-2">
                    <input
                      type="checkbox"
                      aria-label={ui('PMID') + ' ' + e.pmid}
                      checked={picked.includes(e.pmid)}
                      disabled={!picked.includes(e.pmid) && picked.length >= 10}
                      onChange={(event) =>
                        choose(
                          event.target.checked ? [...picked, e.pmid] : picked.filter((p) => p !== e.pmid),
                        )
                      }
                    />
                    <a
                      className="min-w-40 flex-1 break-words text-xs underline"
                      href={citationUrl(e.pmid)}
                      target="_blank"
                      rel="noopener noreferrer"
                      translate="no"
                    >
                      {e.title} · {e.pmid}
                    </a>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-pressed={e.starred}
                      aria-label={ui('Starred') + ' ' + e.pmid}
                      onClick={() => edit({ starred: !e.starred })}
                    >
                      <Star className={e.starred ? 'size-4 fill-current' : 'size-4'} />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-pressed={e.read}
                      onClick={() => edit({ read: !e.read })}
                    >
                      {e.read ? ui('Read') : ui('Unread')}
                    </Button>
                    {entries.length > 1 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => save(entries.filter((item) => item !== e))}
                      >
                        {ui('Remove')}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
            {!visible.length && <p>{ui('No matches')}</p>}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                disabled={!picked.length}
                onClick={() => open(entries.filter((e) => picked.includes(e.pmid)))}
              >
                {ui('Open selected references')} ({picked.length}/10)
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setDeleting(!deleting)}>
                {deleting ? ui('Cancel') : ui('Delete reading list')}
              </Button>
              {deleting && (
                <Button type="button" size="sm" variant="destructive" onClick={remove}>
                  {ui('Confirm deletion')}
                </Button>
              )}
            </div>
          </>
        )}
      </fieldset>
    </details>
  );
}
