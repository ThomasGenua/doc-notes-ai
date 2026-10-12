import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api/client';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { clinicTodayDate } from '@/lib/followUpDates';
import { ACTION_LABELS, availableActions, CONFIRMATION, lifecycleErrorMessage, needsReload, submitIssue, type FollowUpAction } from '@/lib/followUpLifecycle';
import { LifecycleForm, type LifecycleDraft } from './NoteFollowUpTasks';
import { toast } from 'sonner';

export interface LifecycleTask { id: string; title: string; status: string; due_date: string | null; updated_at: string }

/** Shared with the note workflow: no checkbox or bulk action can imply work was sent. */
export function TaskLifecycleControls({ task, onChanged, allowedActions }: { task: LifecycleTask; onChanged: () => void; allowedActions?: readonly FollowUpAction[] }) {
  const ui = useUiTranslation();
  const [draft, setDraft] = useState<LifecycleDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const open = (action: FollowUpAction) => {
    setError(null);
    setDraft({ taskId: task.id, action, outcome: null, dueDate: task.due_date, note: '', idempotencyKey: crypto.randomUUID() });
  };
  const submit = async () => {
    if (!draft || busy.current) return;
    if (!task.updated_at) { setError(ui('This list is out of date. Reload the note before changing a reminder.')); return; }
    const issue = submitIssue(draft.action, draft, task, clinicTodayDate());
    if (issue) { setError(ui(issue)); return; }
    busy.current = true;
    setSaving(true);
    try {
      const result = await api.rpc('act_on_follow_up_task', {
        p_task_id: task.id, p_action: draft.action, p_expected_updated_at: task.updated_at,
        p_outcome: draft.outcome, p_due_date: draft.action === 'reschedule' ? draft.dueDate ?? '' : null,
        p_note: draft.note.trim() || null, p_idempotency_key: draft.idempotencyKey,
      });
      if (result.error) {
        const message = ui(lifecycleErrorMessage(result.error));
        setError(message);
        // A parent refresh may unmount this row. Keep the explanation visible
        // in the toast as well, instead of losing it with the stale form.
        toast.error(message);
        if (needsReload(result.error)) { setDraft(null); onChanged(); }
      } else { toast.success(ui(CONFIRMATION[draft.action])); setDraft(null); setError(null); onChanged(); }
    } finally { busy.current = false; setSaving(false); }
  };
  return <div onClick={event => event.stopPropagation()} className="space-y-2">
    {!draft && <div className="flex gap-2 flex-wrap">{availableActions(task.status).filter(action => !allowedActions || allowedActions.includes(action)).map(action =>
      <Button key={action} size="sm" variant="outline" onClick={() => open(action)}>{ui(ACTION_LABELS[action])}</Button>)}</div>}
    {draft && <LifecycleForm draft={draft} task={task} saving={saving} blocked={error} ui={ui}
      onChange={patch => { if (!busy.current) setDraft(current => current ? { ...current, ...patch, idempotencyKey: crypto.randomUUID() } : current); }}
      onCancel={() => { if (!busy.current) { setDraft(null); setError(null); } }} onSubmit={() => void submit()} />}
    {error && !draft && <p role="alert">{error}</p>}
  </div>;
}
