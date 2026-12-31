import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useUnsavedWork } from '@/hooks/useUnsavedWork';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { reviewTarget, type AppraisalReview, type LibraryItem } from '@/lib/clinicalWorkbench';
import { citationUrl } from '@/lib/literatureReview';

export type CitationCheck = {
  pmid: string;
  title: string;
  date: string;
  previousHash: string;
  currentHash: string;
  notices: string[];
  changed: boolean;
  hasAbstract: boolean;
  excerpts: { quote: string; status: 'matched' | 'missing' | 'ambiguous'; before?: string; after?: string }[];
};
type AppraisalCheck = {
  libraryId: string;
  libraryHash: string;
  canRenew: boolean;
  consistent: boolean;
  clear: boolean;
  items: CitationCheck[];
};
export type ReviewReport = { today: string; checkedAt: string; appraisals: AppraisalCheck[] };
type PastReviews = {
  items: { version: number; reviewBy: string; review: AppraisalReview | null }[];
  next: number | null;
};
export type Receipt = { id: string; version: number; reviewBy: string };
type Reviewed = { item: LibraryItem; check: AppraisalCheck };

// Resolve links only from PubMed IDs. Notice text is displayed as supplied.
export function CitationReview({ row }: { row: CitationCheck }) {
  const ui = useUiTranslation();
  const links = [
    ...new Set(row.notices.flatMap((n) => [...n.matchAll(/\bPMID:\s*([1-9]\d{0,8})\b/gi)].map((m) => m[1]))),
  ];
  return (
    <article className="min-w-0 space-y-2 break-words rounded border bg-background p-3">
      <a
        className="font-medium underline"
        href={citationUrl(row.pmid)}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
        translate="no"
      >
        {row.title}
      </a>
      <p className="text-xs text-muted-foreground">
        {ui('PMID')} {row.pmid} · {row.date}
      </p>
      <p className={row.changed ? 'font-medium text-destructive' : ''}>
        {ui(
          row.changed
            ? 'Source changed — review the original publication.'
            : 'No metadata change detected — not proof of validity.',
        )}
      </p>
      {row.hasAbstract === false && <p>{ui('No abstract available.')}</p>}
      {row.notices.length ? (
        <div className="rounded border border-destructive p-2 space-y-1">
          <strong>{ui('Publication notice')}</strong>
          {row.notices.map((n, i) => (
            <p key={i} translate="no">
              {n}
            </p>
          ))}
          {links.map((pmid) => (
            <a
              key={pmid}
              className="block underline"
              href={citationUrl(pmid)}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
            >
              {ui('Open linked publication')} · {ui('PMID')} {pmid}
            </a>
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground">
          {ui('No notices returned; this does not rule out corrections or retractions.')}
        </p>
      )}
      {row.excerpts?.map((excerpt, i) => (
        <div key={i} className="border-l-2 pl-3">
          <strong>
            {excerpt.status === 'matched'
              ? ui('Exact excerpt found')
              : excerpt.status === 'missing'
                ? ui('Excerpt missing')
                : ui('Excerpt appears more than once')}
          </strong>
          <blockquote className="whitespace-pre-wrap" translate="no">
            {excerpt.before}
            <mark className="rounded bg-primary/10 text-foreground">{excerpt.quote}</mark>
            {excerpt.after}
          </blockquote>
        </div>
      ))}
      {row.excerpts?.length === 0 && <p>{ui('No saved excerpts for this source.')}</p>}
      <details>
        <summary className="cursor-pointer">{ui('Source hashes')}</summary>
        <pre className="whitespace-pre-wrap break-all" translate="no">
          {row.previousHash}
          {'\n'}
          {row.currentHash}
        </pre>
      </details>
    </article>
  );
}

export function ReviewHistory({ item }: { item: LibraryItem }) {
  const ui = useUiTranslation(),
    client = useWorkflowClient('review-history:' + item.id);
  const [data, setData] = useState<PastReviews | null>(null);
  async function load(before?: number) {
    const result = await client.run<PastReviews>('research/review-history', {
      ...reviewTarget(item),
      ...(before ? { before } : {}),
    });
    if (!result) {
      setData(null);
      return;
    }
    setData({ items: before ? [...(data?.items ?? []), ...result.items] : result.items, next: result.next });
  }
  return (
    <div className="space-y-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={client.busy}
        aria-expanded={!!data}
        onClick={() => (data ? setData(null) : void load())}
      >
        {ui('Private review history')}
      </Button>
      {data && (
        <ol className="space-y-2">
          {data.items.map((v) => (
            <li key={v.version} className="rounded bg-muted p-2">
              <p>
                {ui('Version')} {v.version} · {ui('Review by')} {v.reviewBy}
              </p>
              {v.review && (
                <>
                  <p>
                    {ui('Reviewed on')} {v.review.reviewedOn}
                  </p>
                  <p translate="no" className="whitespace-pre-wrap">
                    {v.review.note}
                  </p>
                </>
              )}
            </li>
          ))}
        </ol>
      )}
      {data?.next && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={client.busy}
          onClick={() => void load(data.next!)}
        >
          {ui('Older')}
        </Button>
      )}
      {client.error && (
        <p role="alert" lang="en">
          {client.error}
        </p>
      )}
    </div>
  );
}

export function ReviewFindings({
  report,
  items,
  onSave,
}: {
  report: ReviewReport;
  items: LibraryItem[];
  onSave: (item: LibraryItem, receipt: Receipt) => void;
}) {
  const ui = useUiTranslation();
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [renew, setRenew] = useState<Reviewed | null>(null);
  const reviewed = report.appraisals
    .flatMap((check) => {
      const item = items.find((i) => i.id === check.libraryId && i.hash === check.libraryHash);
      return item ? [{ check, item }] : [];
    })
    .sort((a, b) => Number(a.check.clear) - Number(b.check.clear));
  const sources = new Map<string, { source: CitationCheck; appraisals: LibraryItem[] }>();
  for (const { item, check } of reviewed) {
    for (const row of check.items) {
      const ref = sources.get(row.pmid) ?? { source: row, appraisals: [] };
      ref.appraisals.push(item);
      sources.set(row.pmid, ref);
    }
  }
  const issues = reviewed.filter(({ check }) => !check.clear);
  const shared = [...sources.values()].filter((s) => s.appraisals.length > 1);
  if (!reviewed.length) return null;
  return (
    <section className="space-y-3 rounded-lg border bg-muted/30 p-3" aria-label={ui('Appraisal checks')}>
      <p role="status">
        {ui('Source check time')} · {new Date(report.checkedAt).toLocaleString()}
      </p>
      <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[
          [ui('Appraisals'), reviewed.length],
          [ui('Distinct publications'), sources.size],
          [ui('Shared publications'), shared.length],
          [ui('Needs review'), issues.length],
        ].map(([name, count]) => (
          <div key={name} className="rounded-md border bg-background p-2">
            <dt className="text-xs text-muted-foreground">{name}</dt>
            <dd className="text-lg font-semibold tabular-nums">{count}</dd>
          </div>
        ))}
      </dl>
      {shared.map(({ source, appraisals }) => (
        <div key={source.pmid} className="border-l-2 border-primary pl-3 text-sm">
          <a
            className="underline"
            href={citationUrl(source.pmid)}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            translate="no"
          >
            {source.title} · {ui('PMID')} {source.pmid}
          </a>
          <p>
            {ui('Cited by')} · <span translate="no">{appraisals.map((i) => i.name).join(' / ')}</span>
          </p>
        </div>
      ))}
      <p className="text-sm">
        {ui(
          'An exact match checks the wording only. Verify the publication and your interpretation before renewing.',
        )}
      </p>
      <label className="block">
        <input type="checkbox" checked={issuesOnly} onChange={(e) => setIssuesOnly(e.target.checked)} />{' '}
        {ui('Needs review only')}
      </label>
      {issuesOnly && !issues.length && <p>{ui('No entries in this view.')}</p>}
      {(issuesOnly ? issues : reviewed).map(({ item, check }) => (
        <details key={item.id} className="min-w-0 space-y-2 rounded border bg-card p-3">
          <summary className="cursor-pointer">
            <strong translate="no">{item.name}</strong> ·{' '}
            {check.clear ? ui('Sources match') : ui('Needs review')}
          </summary>
          {!check.consistent && (
            <p className="text-destructive">
              {ui('Some references or excerpts could not be linked. Review the original appraisal.')}
            </p>
          )}
          {check.items.map((row) => (
            <CitationReview key={row.pmid} row={row} />
          ))}
          {check.canRenew ? (
            <Button type="button" onClick={() => setRenew({ item, check })}>
              {ui('Review for renewal')}
            </Button>
          ) : (
            <p>
              {ui(
                'Renewal requires a private, unapproved appraisal with unchanged abstracts, matching excerpts and no publication notices.',
              )}
            </p>
          )}
        </details>
      ))}
      {renew && (
        <RenewAppraisal
          item={renew.item}
          today={report.today}
          close={() => setRenew(null)}
          done={(receipt) => {
            onSave(renew.item, receipt);
            setRenew(null);
          }}
        />
      )}
    </section>
  );
}

function RenewAppraisal({
  item,
  today,
  close,
  done,
}: {
  item: LibraryItem;
  today: string;
  close: () => void;
  done: (receipt: Receipt) => void;
}) {
  const ui = useUiTranslation();
  const client = useWorkflowClient('renew:' + item.id);
  const [note, write] = useState(''),
    [date, setDate] = useState(''),
    [confirmed, confirm] = useState(false);
  const [discard, askDiscard] = useState(false);
  const dirty = useRef(false),
    retry = useRef({ signature: '', id: '' });
  function edit() {
    dirty.current = true;
    confirm(false);
    askDiscard(false);
  }
  function cancel() {
    if (client.busy) return;
    if (dirty.current) askDiscard(true);
    else close();
  }
  const ready = !!note.trim() && date > today;
  async function save() {
    if (!ready || !confirmed || client.busy) return false;
    const input = {
      ...reviewTarget(item),
      note: note.trim(),
      reviewBy: date,
      confirmed: true,
      noPatientData: true,
    };
    const signature = JSON.stringify(input);
    if (retry.current.signature !== signature) retry.current = { signature, id: crypto.randomUUID() };
    const response = await client.run<Receipt>('research/renew-appraisal', {
      ...input,
      id: retry.current.id,
    });
    if (!response) return false;
    dirty.current = false;
    done(response);
    return true;
  }
  useUnsavedWork('review:' + item.id, {
    dirty: () => dirty.current,
    save,
    discard: async () => {
      dirty.current = false;
      close();
    },
    abandon: () => {
      client.invalidate();
      dirty.current = false;
      close();
    },
  });
  const tomorrow = new Date(today + 'T00:00:00Z');
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl [&_button]:h-auto [&_button]:whitespace-normal">
        <DialogHeader>
          <DialogTitle>{ui('Renew private appraisal')}</DialogTitle>
          <DialogDescription>
            {ui(
              'Saving sends the publication IDs to PubMed again. A new private version preserves the original text and carries no clinic approval.',
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-2 text-sm break-words">
          <strong translate="no">{item.name}</strong> · {ui('Version')} {item.version}
          <p>
            {ui('Review by')} {item.content.reviewBy}
          </p>
          <pre
            className="max-h-48 whitespace-pre-wrap break-words overflow-y-auto rounded bg-muted p-3"
            translate="no"
          >
            {item.content.body}
          </pre>
        </div>
        <fieldset disabled={client.busy} className="space-y-3">
          <label className="block">
            {ui('Review note')}
            <textarea
              rows={3}
              className="block w-full rounded border bg-background p-2"
              value={note}
              maxLength={1000}
              onChange={(e) => {
                edit();
                write(e.target.value);
              }}
            />
          </label>
          <label className="block">
            {ui('Next review date')}
            <input
              type="date"
              min={tomorrow.toISOString().slice(0, 10)}
              className="block rounded border bg-background p-2"
              value={date}
              onChange={(e) => {
                edit();
                setDate(e.target.value);
              }}
            />
          </label>
          {date && date <= today && <p role="alert">{ui('Choose a future review date.')}</p>}
          <label className="block">
            <input
              type="checkbox"
              disabled={!ready}
              checked={confirmed}
              onChange={(e) => confirm(e.target.checked)}
            />{' '}
            {ui(
              'I reviewed the original publications and this appraisal. My note contains no patient information.',
            )}
          </label>
          {client.error && (
            <p role="alert" lang="en">
              {client.error}
            </p>
          )}
          {discard ? (
            <div className="flex gap-2 flex-wrap">
              <Button type="button" variant="outline" onClick={() => askDiscard(false)}>
                {ui('Keep editing')}
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  dirty.current = false;
                  close();
                }}
              >
                {ui('Discard review note')}
              </Button>
            </div>
          ) : (
            <div className="flex gap-2 flex-wrap">
              <Button type="button" variant="outline" onClick={cancel}>
                {ui('Cancel')}
              </Button>
              <Button type="button" disabled={!confirmed || !ready} onClick={() => void save()}>
                {ui('Recheck and save private version')}
              </Button>
            </div>
          )}
          {client.busy && <p role="status">{ui('Checking selected sources…')}</p>}
        </fieldset>
      </DialogContent>
    </Dialog>
  );
}
