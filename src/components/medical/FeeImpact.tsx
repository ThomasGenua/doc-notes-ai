import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useReviewDisclosure } from '@/hooks/useReviewDisclosure';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import type {
  ClinicBilling,
  FeeImpactKind,
  FeeImpactMatch,
  OntarioBookPreview,
  OntarioFeeImpact,
  OntarioImpactEvidence,
} from '@/lib/api/database.types';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import { formatCents } from '@/lib/ohip';

type Props = {
  board: ClinicBilling;
  preview: OntarioBookPreview & { input: { schedule: unknown } | { restore: string } };
};
type Change = OntarioFeeImpact['items'][number];
type Filter = 'all' | FeeImpactKind;

export function FeeImpact({ board, preview }: Props) {
  const ui = useUiTranslation();
  const [open, setOpen] = useReviewDisclosure();
  if (!board.practiceId) return null;
  return (
    <section className="rounded-lg border p-3 space-y-2" aria-label={ui('Impact on signed visits')}>
      <Button
        type="button"
        className="h-auto whitespace-normal"
        variant="outline"
        size="sm"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {ui('Impact on signed visits')}
      </Button>
      {open && (
        <VisitComparison
          key={board.practiceId + board.feeBook.version + preview.hash}
          board={board}
          preview={preview}
        />
      )}
    </section>
  );
}

function VisitComparison({ board, preview }: Props) {
  const ui = useUiTranslation();
  const client = useWorkflowClient('fee-impact');
  const [confirmed, confirm] = useState(false);
  const [result, setResult] = useState<OntarioFeeImpact | null>(null);
  const [detail, setDetail] = useState<OntarioImpactEvidence | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [offset, setOffset] = useState(0);
  const visits = new Map(board.items.flatMap((r) => (r.noteId ? [[r.noteId, r] as const] : [])));
  const noteIds = [...visits.keys()].slice(0, 500);
  const body = {
    practiceId: board.practiceId,
    version: board.feeBook.version,
    proposal: { ...preview.input, checksum: preview.checksum },
    confirmed,
  };
  const labels = {
    all: ui('All'),
    added: ui('Added'),
    removed: ui('Removed'),
    changed: ui('Changed'),
    recheck: ui('Recheck dismissal'),
  };
  const filtered =
    result?.items.filter((v) => filter === 'all' || v.changes.some((c) => c.kind === filter)) ?? [];
  function page(start: number, kind: Filter = filter) {
    setOffset(start);
    setFilter(kind);
    setDetail(null);
    client.setError('');
  }
  function clear() {
    setResult(null);
    page(0, 'all');
  }
  async function compare() {
    clear();
    if (!confirmed || !noteIds.length) return;
    setResult(await client.run<OntarioFeeImpact>('ohip/fee-impact', { ...body, noteIds }));
  }
  async function review(v: Change) {
    setDetail(null);
    if (!confirmed || v.snapshot === detail?.snapshot) return;
    const receipt = await client.run<OntarioImpactEvidence>('ohip/impact-evidence', {
      ...body,
      noteId: v.noteId,
      snapshot: v.snapshot,
    });
    if (
      receipt &&
      receipt.snapshot === v.snapshot &&
      receipt.noteId === v.noteId &&
      receipt.patientId === v.patientId &&
      receipt.day === v.day
    )
      setDetail(receipt);
  }
  function column(label: string, source: string | null, match: FeeImpactMatch | null) {
    return (
      <div className="space-y-1 rounded bg-muted p-2 min-w-0">
        <strong>{label}</strong>
        {source && <p>{source}</p>}
        {match ? (
          <>
            <p>
              {match.description} ·{' '}
              {match.unitCents === null ? ui('Variable rate') : formatCents(match.unitCents)}
            </p>
            <blockquote className="border-l-2 border-primary pl-2 whitespace-pre-wrap">
              {match.quote}
            </blockquote>
            {!!match.requirements.length && (
              <ul className="list-disc pl-5">
                {match.requirements.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <p>{source ? ui('No match') : ui('The fee book does not cover the service date.')}</p>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-3 text-sm" aria-busy={client.busy}>
      <p>{ui('Compares fee suggestions using signed notes. No fee book, decision or claim is changed.')}</p>
      {(board.more || visits.size > 500) && (
        <p className="font-medium">
          {ui('Partial comparison. Only the first 500 visits loaded on this board can be checked.')}
        </p>
      )}
      <fieldset disabled={client.busy} className="flex flex-wrap items-center gap-3">
        <label>
          <input
            type="checkbox"
            checked={confirmed}
            disabled={!noteIds.length}
            onChange={(e) => {
              clear();
              confirm(e.target.checked);
            }}
          />{' '}
          {ui('I want to check eligible signed visits on this board.')}
        </label>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!confirmed || !noteIds.length}
          onClick={() => void compare()}
        >
          {ui('Compare visit suggestions')}
        </Button>
      </fieldset>
      {!noteIds.length && <p>{ui('No visits to compare.')}</p>}
      {client.busy && <p role="status">{ui('Loading…')}</p>}
      {client.error && (
        <p role="alert">
          {client.error === 'Billing or chart details changed. Refresh the visit and review it again.' ? (
            ui('Refresh the board and compare again.')
          ) : (
            <span lang="en">{client.error}</span>
          )}
        </p>
      )}
      {result && (
        <>
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2" role="status">
            {[
              [ui('Eligible visits'), result.checked],
              [ui('Visits with changes'), result.items.length],
              [ui('Not eligible'), result.omitted],
              [ui('Outside proposed dates'), result.uncovered],
              [ui('Skipped at 20 matches'), result.capped],
            ].map(([name, n]) => (
              <div key={name} className="rounded border p-2">
                <dt className="text-muted-foreground">{name}</dt>
                <dd className="text-base font-semibold tabular-nums">{n}</dd>
              </div>
            ))}
          </dl>
          {!!result.items.length && (
            <>
              <label>
                {ui('Suggestion change')}{' '}
                <select
                  className="rounded border bg-background p-2"
                  aria-label={ui('Suggestion change')}
                  value={filter}
                  disabled={client.busy}
                  onChange={(e) => page(0, e.target.value as Filter)}
                >
                  {(Object.keys(labels) as Filter[]).map((key) => (
                    <option value={key} key={key}>
                      {labels[key]}
                    </option>
                  ))}
                </select>
              </label>
              {result.items.some((v) => v.changes.some((c) => c.kind === 'recheck')) && (
                <p>
                  {ui('Replacing the book would bring back previously dismissed suggestions for review.')}
                </p>
              )}
              {!filtered.length && <p>{ui('No match')}</p>}
              <ul className="space-y-2">
                {filtered.slice(offset, offset + 10).map((v) => {
                  const row = visits.get(v.noteId);
                  if (!row || row.patientId !== v.patientId || row.day !== v.day)
                    return <li key={v.noteId}>{ui('Refresh the board and compare again.')}</li>;
                  const active = v.snapshot === detail?.snapshot;
                  return (
                    <li key={v.noteId} className="rounded border p-3 space-y-2 break-words">
                      <strong>
                        {row.patient} · {row.day}
                      </strong>
                      <p>{v.changes.map((c) => c.code + ' · ' + labels[c.kind]).join(' / ')}</p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-auto whitespace-normal"
                        aria-expanded={active}
                        disabled={client.busy}
                        onClick={() => void review(v)}
                      >
                        {ui('Review changed suggestions')}
                      </Button>
                      {active &&
                        detail.changes.map((c) => (
                          <div className="space-y-1" key={c.code}>
                            <p className="font-medium">
                              {c.code} · {labels[c.kind]}
                            </p>
                            <div className="grid sm:grid-cols-2 gap-2">
                              {column(ui('Current'), detail.current, c.current)}
                              {column(ui('Proposed'), detail.proposed, c.proposed)}
                            </div>
                          </div>
                        ))}
                    </li>
                  );
                })}
              </ul>
              {filtered.length > 10 && (
                <div className="flex flex-wrap gap-2 items-center">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={client.busy || !offset}
                    onClick={() => page(offset - 10)}
                  >
                    {ui('Previous page')}
                  </Button>
                  <span>
                    {offset + 1}–{Math.min(offset + 10, filtered.length)} / {filtered.length}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={client.busy || offset + 10 >= filtered.length}
                    onClick={() => page(offset + 10)}
                  >
                    {ui('Next page')}
                  </Button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
