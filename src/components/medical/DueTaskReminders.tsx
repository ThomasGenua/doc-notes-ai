import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { Button } from '@/components/ui/button';
import { addCalendarDays } from '@/lib/followUpDates';
import { TaskLifecycleControls, type LifecycleTask } from './TaskLifecycleControls';

interface Reminder extends LifecycleTask { patient_name: string | null; source_note_id: string | null }
interface Queue { today: string; total: number; rows: Reminder[] }

/** Private in-app nudges only: no email, push, automatic contact or completion. */
export function DueTaskReminders({ onOpenNote }: { onOpenNote: (id: string) => void }) {
  const ui = useUiTranslation();
  const { user } = useAuth();
  const owner = user?.id;
  const [limit, setLimit] = useState(20);
  const [queue, setQueue] = useState<{ owner: string; value: Queue } | null>(null);
  const [failed, setFailed] = useState(false);
  // The list was out of date when a reminder was acted on; it has been reloaded.
  const [changedElsewhere, setChangedElsewhere] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const generation = useRef(0);
  const pending = useRef<{ id: string; action: string; key: string; version: string; until: string | null } | null>(null);
  const current = queue && queue.owner === owner ? queue.value : null;
  const invalidateRequests = useCallback(() => { generation.current += 1; }, []);
  const load = useCallback(async () => {
    const sequence = ++generation.current;
    if (!owner) { setQueue(null); return; }
    const { data, error } = await api.rpc<Queue>('due_task_reminders', { p_limit: limit });
    if (sequence !== generation.current) return;
    if (error || !data) { setFailed(true); return; }
    setQueue({ owner, value: data }); setFailed(false);
  }, [owner, limit]);
  useEffect(() => {
    setQueue(null); setFailed(false); setChangedElsewhere(false); pending.current = null;
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 60_000);
    const visible = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', visible);
    return () => { invalidateRequests(); clearInterval(timer); document.removeEventListener('visibilitychange', visible); };
  }, [load, invalidateRequests]);
  const act = async (task: Reminder, action: 'acknowledge' | 'snooze') => {
    if (busy || !current) return;
    setChangedElsewhere(false);
    // Keep the same receipt after an uncertain response, including across a
    // refresh which might reveal that the first request actually landed.
    if (!pending.current || pending.current.id !== task.id || pending.current.action !== action) {
      pending.current = { id: task.id, action, key: crypto.randomUUID(), version: task.updated_at,
        until: action === 'snooze' ? addCalendarDays(current.today, 1) : null };
    }
    const command = pending.current;
    const sequence = generation.current;
    setBusy(task.id);
    try {
      const { error } = await api.rpc('set_task_reminder', { p_task_id: task.id, p_action: action,
        p_expected_updated_at: command.version, p_until: command.until, p_idempotency_key: command.key });
      if (sequence !== generation.current) return;
      if (error && (error.code === '40001' || error.code === '55000')) {
        // The reminder moved since this list was read. Every retry with the
        // version on screen would be refused again until the next poll, so
        // read the list again now and say why it changed under the clinician.
        pending.current = null;
        await load();
        setChangedElsewhere(true);
      } else if (error) { setFailed(true); }
      else { pending.current = null; await load(); }
    } finally { setBusy(null); }
  };
  if (!owner) return null;
  return <section className="rounded-lg border p-4 space-y-3" aria-label={ui('Follow-up reminders')}>
    <h2 className="font-semibold">{ui('Follow-up reminders')}</h2>
    <p className="text-xs text-muted-foreground">{ui('Acknowledging or snoozing changes this reminder only. It does not complete the task or change its due date.')}</p>
    {failed && <p role="alert">{ui('Reminders could not be refreshed or saved. Check again; do not assume the queue is empty.')}</p>}
    {changedElsewhere && <p role="status">{ui('This reminder was changed elsewhere. The list has been refreshed.')}</p>}
    <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => { setChangedElsewhere(false); void load(); }}>{ui('Refresh commitments')}</Button>
    {!current && !failed && <p role="status">{ui('Checking commitments…')}</p>}
    {current && !failed && <p role="status">{ui('{count} reminders need attention.', { count: current.total })}</p>}
    <ul className="space-y-3">{current?.rows.map(task => <li key={task.id} className="border-t pt-2 space-y-2">
      <p className="font-medium">{task.title}</p><p>{task.patient_name} · {task.due_date}</p>
      <div className="flex gap-2 flex-wrap">
        <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void act(task, 'acknowledge')}>{ui('Acknowledge for today')}</Button>
        <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void act(task, 'snooze')}>{ui('Snooze until tomorrow')}</Button>
        {task.source_note_id && <Button size="sm" variant="outline" onClick={() => onOpenNote(task.source_note_id!)}>{ui('Open source note')}</Button>}
      </div>
      <TaskLifecycleControls key={task.updated_at} task={task} onChanged={() => void load()} />
    </li>)}</ul>
    {current && current.total > current.rows.length && <p>{ui('This queue is incomplete. More tasks remain to be checked.')}
      {limit < 1000 && <Button variant="outline" onClick={() => setLimit(n => Math.min(1000,n + 20))}>{ui('Load more commitments')}</Button>}</p>}
  </section>;
}
