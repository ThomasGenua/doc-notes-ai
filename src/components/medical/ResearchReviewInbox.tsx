import {
  CitationReview,
  ReviewFindings,
  ReviewHistory,
  type CitationCheck,
  type Receipt,
  type ReviewReport,
} from './AppraisalReview';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { reviewTarget, type LibraryItem } from '@/lib/clinicalWorkbench';
import { StudyComparisonTable } from './StudyComparison';
interface Recheck {
  checkedAt: string;
  items: CitationCheck[];
}
export function ResearchReviewCard({
  item,
  onLearn,
}: {
  item: LibraryItem;
  onLearn: (item: LibraryItem) => void;
}) {
  const ui = useUiTranslation(),
    client = useWorkflowClient(`research-recheck:${item.id}:${item.hash}`),
    [result, setResult] = useState<Recheck | null>(null);
  return (
    <details className="min-w-0 break-words border rounded p-3 space-y-3">
      <summary translate="no">
        {item.name} · v{item.version} · {item.content.reviewBy}
      </summary>
      <p>
        {ui('Review by')}: {item.content.reviewBy}
      </p>
      <p>{ui(item.usable ? 'Current approved version' : 'Not available for clinical preparation')}</p>
      <pre className="whitespace-pre-wrap break-words" translate="no">
        {item.content.body}
      </pre>
      {item.content.studyComparison && <StudyComparisonTable rows={item.content.studyComparison} />}
      {item.content.canadianReference ? (
        <>
          <p>
            {ui(
              'Clinician-entered Canada.ca citation. No automated source check is available. Reopen the original to review updates, withdrawal and local applicability; record any revision explicitly.',
            )}
          </p>
          <a
            className="underline"
            href={item.content.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
          >
            {ui('Open original Canadian source')}
          </a>
        </>
      ) : (
        <>
          <p>
            {ui(
              'Only saved PubMed IDs are sent. Rechecking never changes this snapshot, its review date or approval.',
            )}
          </p>
          <Button
            variant="outline"
            disabled={client.busy}
            onClick={async () => {
              setResult(null);
              const r = await client.run<Recheck>('research/recheck', {
                libraryId: item.id,
                libraryHash: item.hash,
                confirmed: true,
              });
              if (r) setResult(r);
            }}
          >
            {ui('Recheck saved PubMed sources')}
          </Button>
        </>
      )}{' '}
      <Button variant="outline" disabled={client.busy} onClick={() => onLearn(item)}>
        {ui('Record learning from this appraisal')}
      </Button>
      {!item.approved &&
        !item.practice_id &&
        !item.content.canadianReference &&
        item.content.revision === 'PubMed abstract appraisal' && <ReviewHistory item={item} />}
      {result && (
        <div role="status" className="space-y-3">
          <p>
            {ui('Source check time')}: {new Date(result.checkedAt).toLocaleString()}
          </p>
          {result.items.map((row) => (
            <CitationReview key={row.pmid} row={row} />
          ))}
        </div>
      )}
      {client.error && (
        <p role="alert" lang="en">
          {client.error}
        </p>
      )}
    </details>
  );
}
export function ResearchReviewInbox({ onLearn }: { onLearn: (item: LibraryItem) => void }) {
  const ui = useUiTranslation(),
    [window, setWindow] = useState<'due' | 'soon' | 'all'>('due'),
    client = useWorkflowClient(`research-review:${window}`),
    [items, setItems] = useState<LibraryItem[]>([]),
    [today, setToday] = useState(''),
    [cursor, setCursor] = useState<{ reviewBy: string; id: string } | null>(null);
  async function load(next?: typeof cursor) {
    setItems([]);
    setToday('');
    const r = await client.run<{ items: LibraryItem[]; today: string; nextCursor: typeof cursor }>(
      'workbench-library/review-queue',
      { window, ...(next ? { cursor: next } : {}) },
    );
    if (r) {
      setItems(r.items);
      setToday(r.today);
      setCursor(r.nextCursor);
    }
  }
  return (
    <section className="min-w-0 space-y-3 break-words" aria-label={ui('Evidence review inbox')}>
      <h2>{ui('Evidence review inbox')}</h2>
      <p>
        {ui('Latest owned evidence versions only. Archived or withdrawn material is not a review reminder.')}
      </p>
      <label>
        {ui('Review window')}
        <select
          className="block border rounded p-2"
          value={window}
          disabled={client.busy}
          onChange={(e) => {
            setWindow(e.target.value as typeof window);
            setItems([]);
            setCursor(null);
            setToday('');
          }}
        >
          {(
            [
              ['due', 'Due today or overdue'],
              ['soon', 'Next 30 days'],
              ['all', 'All current entries'],
            ] as const
          ).map(([value, label]) => (
            <option key={value} value={value}>
              {ui(label)}
            </option>
          ))}
        </select>
      </label>
      <Button disabled={client.busy} onClick={() => void load()}>
        {ui('Load review inbox')}
      </Button>
      {today && (
        <p>
          {ui('Clinic date')}: {today}
        </p>
      )}
      {today && !items.length && <p>{ui('No entries in this view.')}</p>}
      {items.length > 0 && <ReviewPage items={items} onLearn={onLearn} />}
      {cursor && (
        <Button variant="outline" disabled={client.busy} onClick={() => void load(cursor)}>
          {ui('Next page')}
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

function publicationIds(item: LibraryItem) {
  if (item.content.canadianReference) return [];
  const pmids = [
    ...item.content.body.matchAll(
      /^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/([1-9]\d{0,8})\/\r?\nSnapshot: [a-f0-9]{64}\r?$/gm,
    ),
  ].map((m) => m[1]);
  return pmids.length <= 5 && new Set(pmids).size === pmids.length ? pmids : [];
}

function ReviewPage({ items, onLearn }: { items: LibraryItem[]; onLearn: (item: LibraryItem) => void }) {
  const ui = useUiTranslation();
  const client = useWorkflowClient('check-appraisals');
  const [selected, setSelected] = useState<string[]>([]);
  const [report, setReport] = useState<ReviewReport | null>(null);
  const [saved, setSaved] = useState<Record<string, Receipt>>({});
  const chosen = items.filter((i) => selected.includes(i.id));
  const ids = [...new Set(chosen.flatMap(publicationIds))];
  function choose(next: string[]) {
    client.setError('');
    setSelected(next);
    setReport(null);
  }
  async function check() {
    setReport(null);
    if (!chosen.length || chosen.length > 5) return;
    const data = await client.run<ReviewReport>('research/check-appraisals', {
      appraisals: chosen.map(reviewTarget),
      confirmed: true,
    });
    if (data) setReport(data);
  }
  const eligible = items.filter((item) => !saved[item.id] && publicationIds(item).length > 0);
  return (
    <div className="space-y-3 min-w-0">
      {!!eligible.length && (
        <section className="rounded-lg border p-3 space-y-3" aria-label={ui('Check saved appraisals')}>
          <h3 className="font-semibold">{ui('Check saved appraisals')}</h3>
          <p className="text-sm text-muted-foreground">
            {ui(
              'Select up to five appraisals. Only the listed publication IDs go to PubMed. This check leaves saved versions unchanged.',
            )}
          </p>
          <div className="flex flex-wrap gap-2 items-center">
            <Button
              type="button"
              variant="outline"
              disabled={client.busy}
              onClick={() => choose(eligible.slice(0, 5).map((i) => i.id))}
            >
              {ui('Select first five')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={!chosen.length || client.busy}
              onClick={() => choose([])}
            >
              {ui('Clear selection')}
            </Button>
          </div>
          <fieldset className="grid gap-2 sm:grid-cols-2" disabled={client.busy}>
            {eligible.map((item) => (
              <label key={item.id} className="flex items-start gap-2 min-w-0 rounded border p-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={selected.includes(item.id)}
                  disabled={chosen.length >= 5 && !selected.includes(item.id)}
                  onChange={(e) =>
                    choose(
                      e.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id),
                    )
                  }
                />
                <span className="min-w-0" translate="no">
                  {item.name} · v{item.version} · {item.content.reviewBy}
                </span>
              </label>
            ))}
          </fieldset>
          {!!ids.length && (
            <p className="text-sm">
              {ui('PMID')} · {ids.join(', ')}
            </p>
          )}
          <Button type="button" disabled={!ids.length || client.busy} onClick={() => void check()}>
            {ui('Check selected sources')} ({chosen.length}/5)
          </Button>
          {client.busy && <p role="status">{ui('Checking selected sources…')}</p>}
          {client.error && (
            <p role="alert" lang="en">
              {client.error}
            </p>
          )}
        </section>
      )}
      {Object.keys(saved).length > 0 && (
        <div role="status" className="rounded border p-3 space-y-1">
          {items.map(
            (item) =>
              saved[item.id] && (
                <p key={item.id}>
                  <strong translate="no">{item.name}</strong> · {ui('Private version saved')} ·{' '}
                  {ui('Version')} {saved[item.id].version} · {ui('Review by')} {saved[item.id].reviewBy}
                </p>
              ),
          )}
          <p className="text-sm">{ui('Reload the inbox to see the new review dates.')}</p>
        </div>
      )}
      {report && (
        <ReviewFindings
          report={report}
          items={chosen}
          onSave={(item, receipt) => {
            setSaved((prev) => ({ ...prev, [item.id]: receipt }));
            setSelected((prev) => prev.filter((id) => id !== item.id));
          }}
        />
      )}
      {items
        .filter((i) => !saved[i.id])
        .map((item) => (
          <ResearchReviewCard key={item.id} item={item} onLearn={onLearn} />
        ))}
    </div>
  );
}
