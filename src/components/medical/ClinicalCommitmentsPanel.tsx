import { useEffect, useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { filterCommitments, priorityLabel, type ClinicalCommitment, type CommitmentFilter } from '@/lib/clinicalCommitments';
import { statusLabel } from '@/lib/followUpLifecycle';
import { isOverdueDate, toCalendarDate } from '@/lib/followUpDates';

const PAGE_SIZE = 100;

/** Read-only queue: completing a reminder is not proof a referral/order was sent. */
export function ClinicalCommitmentsPanel({ onOpenNote, onOpenPatient }: {
  onOpenNote: (id: string) => void;
  onOpenPatient?: (id: string) => void;
}) {
  const { user } = useAuth();
  const ui = useUiTranslation();
  const owner = user?.id;
  const [epoch, setEpoch] = useState(0);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [filter, setFilter] = useState<CommitmentFilter>('all');
  const [result, setResult] = useState<{ owner: string; rows: ClinicalCommitment[]; more: boolean; error: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    if (!owner) { setResult(null); setLoading(false); return; }
    void (async () => {
      try {
        const rows: ClinicalCommitment[] = [];
        // The data API caps each response at 1,000. Read bounded pages rather
        // than interpreting a capped response as proof the queue is exhausted.
        for (let offset = 0; offset <= limit; offset += PAGE_SIZE) {
          const { data, error } = await supabase.from('tasks')
            .select('id,title,patient_id,patient_name,source_note_id,due_date,status,priority')
            .eq('physician_id', owner).neq('status', 'completed').neq('status', 'cancelled')
            .order('due_date', { ascending: true, nullsFirst: false }).order('id', { ascending: true }).range(offset, offset + PAGE_SIZE - 1);
          if (cancelled) return;
          if (error) throw new Error('Task read failed');
          // A `date` column arrives as 'YYYY-MM-DD' or as a timestamp at UTC
          // midnight; either is the same day, read here as one.
          const page = ((data ?? []) as unknown as ClinicalCommitment[]).map(row => ({
            ...row,
            due_date: row.due_date === null ? null : toCalendarDate(row.due_date) ?? row.due_date,
          }));
          rows.push(...page);
          if (page.length < PAGE_SIZE) break;
        }
        setResult({ owner, rows: rows.slice(0, limit), more: rows.length > limit, error: false });
      } catch {
        if (!cancelled) setResult({ owner, rows: [], more: false, error: true });
      } finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [owner, epoch, limit]);
  const current = result?.owner === owner ? result : null;
  const rows = filterCommitments(current?.rows ?? [], filter);
  return <section className="rounded-lg border p-4 space-y-3" aria-label={ui('Clinical commitments')}>
    <div className="flex justify-between gap-2">
      <h2 className="font-semibold">{ui('Clinical commitments')}</h2>
      <Button variant="outline" size="sm" disabled={loading || !owner} onClick={() => { setLimit(PAGE_SIZE); setEpoch(n => n + 1); }}>{ui('Refresh commitments')}</Button>
    </div>
    <p className="text-xs text-muted-foreground">{ui('Open tasks recorded in this app, including note follow-ups. This is not a live EMR, referral, result, or message inbox. Opening an item does not complete it.')}</p>
    <label className="flex gap-2 items-center text-sm">{ui('Show commitments')}
      <select className="border rounded bg-background p-1" value={filter} onChange={e => setFilter(e.target.value as CommitmentFilter)}>
        <option value="all">{ui('All open')}</option><option value="overdue">{ui('Overdue')}</option>
        <option value="today">{ui('Due today')}</option><option value="undated">{ui('No due date')}</option>
      </select>
    </label>
    {!owner ? <p>{ui('Sign in to check commitments.')}</p> : loading ? <p role="status">{ui('Checking commitments…')}</p>
      : current?.error || !current ? <p role="alert">{ui('Commitments could not be checked. Do not treat this as an empty queue. Refresh to retry.')}</p>
      : <>
        {!rows.length && <p>{ui(current.more ? 'No matches in loaded tasks; more tasks remain.' : filter === 'all' ? 'No open tasks recorded in this app.' : 'No open tasks match this filter.')}</p>}
        <ul className="space-y-3">{rows.map(row => <li key={row.id} className="border-t pt-2 space-y-1 text-sm">
          <p className="font-medium">{row.title}</p>
          <p className="text-xs text-muted-foreground">{row.patient_name ?? ui('No patient linked')} · {ui(statusLabel(row.status))} · {ui(priorityLabel(row.priority))}</p>
          <p className={row.due_date && isOverdueDate(row.due_date) ? 'text-destructive' : ''}>{row.due_date ? `${ui('Due')}: ${row.due_date}${isOverdueDate(row.due_date) ? ` (${ui('overdue')})` : ''}` : ui('No due date')}</p>
          {row.source_note_id ? <Button size="sm" variant="outline" onClick={() => onOpenNote(row.source_note_id!)}>{ui('Open source note')}</Button>
            : row.patient_id && onOpenPatient ? <Button size="sm" variant="outline" onClick={() => onOpenPatient(row.patient_id!)}>{ui('Open patient chart')}</Button>
            : <p className="text-xs">{ui('No source note available here. Review in the task workflow.')}</p>}
        </li>)}</ul>
        {current.more && <div className="space-y-2"><p className="text-sm">{ui('This queue is incomplete. More tasks remain to be checked.')}</p>
          <Button variant="outline" onClick={() => setLimit(n => n + PAGE_SIZE)}>{ui('Load more commitments')}</Button></div>}
      </>}
  </section>;
}
