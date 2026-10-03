import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';
import { DocumentTextReviewDialog } from './DocumentTextReviewDialog';
import { loadDocumentQueue, type DocumentQueueItem, type DocumentQueuePage } from '@/lib/documentReviewQueue';

export function DocumentReviewInbox() {
  const { user } = useAuth();
  const ui = useUiTranslation();
  const [opened, setOpened] = useState(false), [filter, setFilter] = useState('all');
  const [page, setPage] = useState<DocumentQueuePage | null>(null), [selected, setSelected] = useState<DocumentQueueItem | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const [cursor, setCursor] = useState<DocumentQueuePage['nextCursor']>(null);
  const [pageOwner, setPageOwner] = useState<string | null>(null);
  const epoch = useRef(0);
  const invalidate = useCallback(() => { epoch.current++; }, []);
  const currentPage = pageOwner === user?.id ? page : null;
  useEffect(() => { invalidate(); setPage(null); setSelected(null); setOpened(false); setCursor(null); return invalidate; }, [user?.id, invalidate]);
  const load = async (nextCursor = cursor, verify = false) => {
    if (!user) return;
    const mine = ++epoch.current; setBusy(true); setError(false); setPage(null);
    const result = await loadDocumentQueue(filter, nextCursor, verify);
    if (mine !== epoch.current) return;
    setBusy(false); setError(Boolean(result.error || !result.data));
    if (result.data && !result.error) { setPageOwner(user.id); setPage(result.data); setCursor(nextCursor); }
  };
  useEffect(() => { if (opened && user) void load(null); /* filter resets page, never leaves another filter's rows visible */
    return invalidate;
  // load intentionally reads the current filter; it is not an effect dependency.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, filter, user?.id, invalidate]);
  return <details className="rounded border p-4 space-y-3" open={opened} onToggle={event => setOpened(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">{ui('Document review inbox')}</summary>
    <p className="text-xs text-muted-foreground">{ui('This is a document review queue, not a results inbox. Opening a document does not approve it. Stored approvals are checked against the original when opened.')}</p>
    <label>{ui('Document review status')}
      <select className="ml-2 border rounded p-1" value={filter} onChange={event => setFilter(event.target.value)} disabled={busy}>
        <option value="all">{ui('All')}</option><option value="not_started">{ui('Not extracted')}</option>
        <option value="draft">{ui('Ready for review')}</option><option value="extracting">{ui('Extracting text')}</option>
        <option value="failed">{ui('Extraction failed')}</option><option value="approved">{ui('Approved copy')}</option>
      </select>
    </label>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" aria-label={ui('Refresh document review inbox')} disabled={busy} onClick={() => void load(null)}>{ui('Refresh')}</Button>
      <Button size="sm" variant="outline" disabled={busy || !currentPage?.items.length} onClick={() => void load(cursor, true)}>{ui('Check originals on this page')}</Button>
      <Button size="sm" variant="outline" disabled={busy || !currentPage?.items.length} onClick={() => setSelected(currentPage!.items[0]!)}>{ui('Review next document')}</Button>
    </div>
    {busy && <p role="status">{ui('Loading document queue…')}</p>}
    {error && <p role="alert">{ui('Document review queue could not be loaded.')}</p>}
    {page && pageOwner === user?.id && <>
      {!page.items.length && <p>{ui('No documents on this page match the selected status.')}</p>}
      <ul className="space-y-2">{page.items.map(item => <li key={item.id} className="rounded border p-2">
        <Button variant="link" className="h-auto p-0 text-left whitespace-normal" onClick={() => setSelected(item)}>{item.patientName} — {item.fileName}</Button>
        <p className="text-xs">{item.state === 'draft' ? ui('Ready for review') : item.state === 'failed' ? ui('Extraction failed') : item.state === 'extracting' ? ui('Extracting text') : item.state === 'approved' ? ui('Approved copy') : ui('Not extracted')}
          {item.sourceStatus === 'changed' && ` · ${ui('Original changed — review again')}`}
          {item.sourceStatus === 'unavailable' && ` · ${ui('Original could not be verified')}`}
          {item.sourceStatus === 'current' && ` · ${ui('Original checked for this page load')}`}
          {item.sourceStatus === 'unchecked' && item.reviewId && ` · ${ui('Original not checked yet')}`}
          {item.abandoned && ` · ${ui('Extraction may have stopped — open to retry')}`}
          {item.archived && ` · ${ui('Archived chart — read only')}`}
        </p>
      </li>)}</ul>
      {page.nextCursor && <Button variant="outline" size="sm" disabled={busy} onClick={() => void load(page.nextCursor)}>{ui('Next page')}</Button>}
    </>}
    {selected && pageOwner === user?.id && <DocumentTextReviewDialog key={`${user?.id}:${selected.patientId}:${selected.id}`} patientId={selected.patientId} documentId={selected.id}
      fileName={`${selected.patientName} — ${selected.fileName}`} filePath="" onClose={() => { setSelected(null); void load(); }} />}
  </details>;
}
