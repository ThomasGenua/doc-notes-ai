import { useState } from 'react';
import { CalendarCheck2 } from 'lucide-react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useWorkflowClient } from '@/lib/connectedWorkflows';
import type { VisitAccountRow, ClinicBilling } from '@/lib/api/database.types';
import { Button } from '@/components/ui/button';

type Check = {
  id: string;
  patient: string;
  dob: string | null;
  ending: string;
  at: string;
  stage: string | null;
  requestId: string;
  hash: string;
  issues: string[];
};
type Batch = {
  day: string;
  direct: boolean;
  partner?: string;
  items: Check[];
  next: { at: string; id: string } | null;
};

export function TomorrowReview() {
  const ui = useUiTranslation();
  const api = useWorkflowClient('tomorrow');
  const [batch, show] = useState<Batch | null>(null);
  const [selected, select] = useState<string[]>([]);
  const [approved, approve] = useState(false);
  const [result, setResult] = useState<Record<string, string>>({});
  async function load(after?: Batch['next']) {
    approve(false);
    select([]);
    setResult({});
    show(null);
    show(await api.run<Batch>('visit-accounts/tomorrow', { after }));
  }
  async function submit() {
    if (!batch || !approved) return;
    const items = batch.items
      .filter((r) => selected.includes(r.id))
      .map(({ id, hash, requestId }) => ({ id, hash, requestId }));
    approve(false);
    const response = await api.run<{ results: Array<{ id: string; stage: string }> }>(
      'visit-accounts/check-cards',
      { items, day: batch.day, approved: true },
    );
    if (response) {
      setResult(Object.fromEntries(response.results.map((r) => [r.id, r.stage])));
      select([]);
    }
  }
  return (
    <fieldset className="mt-3 space-y-3 rounded-lg border bg-muted/20 p-3" disabled={api.busy}>
      <Button variant="outline" size="sm" onClick={() => load()}>
        <CalendarCheck2 className="size-4" />
        {ui('Check tomorrow’s appointments')}
      </Button>
      {api.error && <p role="alert">{api.error}</p>}
      {batch && (
        <>
          <p className="font-medium">
            {batch.day} · {ui('Toronto time')} · {batch.partner}
          </p>
          {!batch.items.length && <p>{ui('No matching visits')}</p>}
          {!batch.direct && (
            <p>
              {ui(
                'Direct validation is unavailable. Review exceptions and use individual checks where supported.',
              )}
            </p>
          )}
          {batch.items.map((r) => (
            <label key={r.id} className="flex items-center gap-3 border-t pt-2">
              <input
                type="checkbox"
                disabled={
                  !batch.direct ||
                  !!result[r.id] ||
                  !!r.issues.length ||
                  !!(r.stage && r.stage !== 'prepared')
                }
                checked={selected.includes(r.id)}
                onChange={(e) => {
                  approve(false);
                  select(e.target.checked ? [...selected, r.id] : selected.filter((i) => i !== r.id));
                }}
              />
              <span>
                {new Date(r.at).toLocaleTimeString([], {
                  timeZone: 'America/Toronto',
                  hour: '2-digit',
                  minute: '2-digit',
                })}{' '}
                · {r.patient} · {r.dob} · •••• {r.ending}
                {!!r.issues.length && <span className="block text-destructive">{r.issues.join(' ')}</span>}
              </span>
              <span role="status" className="ml-auto font-medium">
                {result[r.id] ?? r.stage ?? ui('Unchecked')}
              </span>
            </label>
          ))}
          {!!selected.length && (
            <>
              <label className="block">
                <input type="checkbox" checked={approved} onChange={(e) => approve(e.target.checked)} />{' '}
                {ui(
                  'I reviewed these appointments and approve sharing the card number, version, birth date and visit date with this provider.',
                )}
              </label>
              <Button size="sm" disabled={!approved} onClick={submit}>
                {ui('Validate selected cards')} ({selected.length})
              </Button>
            </>
          )}
          {Object.keys(result).length > 0 && (
            <p role="status">
              {ui('Refresh before retrying unconfirmed checks. Eligibility requires a verified receipt.')}
            </p>
          )}
          {batch.next && (
            <Button
              variant="outline"
              size="sm"
              disabled={selected.length > 0}
              onClick={() => load(batch.next)}
            >
              {ui('Next appointments')}
            </Button>
          )}
        </>
      )}
    </fieldset>
  );
}

export function RecoveryReview({
  row,
  board,
  done,
}: {
  row: VisitAccountRow;
  board: ClinicBilling;
  done: () => void;
}) {
  const ui = useUiTranslation();
  const api = useWorkflowClient('recovery-' + row.noteId);
  const [assigned, assign] = useState(row.assignedTo ?? '');
  if (
    !row.noteId ||
    !row.stamp ||
    (!row.caseVersion &&
      (row.kind === 'invoice' ||
        row.model === 'shadow' ||
        !['missing', 'rejected', 'difference', 'stalled', 'amended'].includes(row.flag ?? '')))
  )
    return null;
  async function save(close: boolean) {
    if (
      await api.run('visit-accounts/track', {
        noteId: row.noteId,
        day: row.day,
        stamp: row.stamp,
        assignee: assigned || null,
        close,
      })
    )
      done();
  }
  return (
    <fieldset disabled={api.busy} className="flex flex-wrap items-end gap-2 rounded-lg bg-muted/50 p-3">
      {row.caseVersion && (
        <p className="w-full">
          {ui('Recovery review')} · {row.caseReason} ·{' '}
          {row.closedAt ? ui('Closed') : row.seenAt ? ui('Acknowledged') : ui('Open')} · {ui('Recovered')}{' '}
          {'CAD ' + ((row.recovered ?? 0) / 100).toFixed(2)}
        </p>
      )}
      <label>
        {ui('Assigned to')}
        <select
          className="block rounded-md border bg-background p-2"
          value={assigned}
          onChange={(e) => assign(e.target.value)}
        >
          <option value="">{ui('Me')}</option>
          {assigned && !board.staff?.some((s) => s.id === assigned) && (
            <option disabled value={assigned}>
              {ui('Unavailable')}
            </option>
          )}
          {board.staff?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <Button
        size="sm"
        variant="outline"
        disabled={!!row.caseVersion && !row.closedAt && assigned === (row.assignedTo ?? '')}
        onClick={() => save(false)}
      >
        {row.closedAt ? ui('Reopen review') : row.caseVersion ? ui('Reassign') : ui('Track recovery')}
      </Button>
      {row.caseVersion && !row.closedAt && (
        <Button variant="outline" size="sm" onClick={() => save(true)}>
          {ui('Close review')}
        </Button>
      )}
      {api.error && <p role="alert">{api.error}</p>}
    </fieldset>
  );
}
