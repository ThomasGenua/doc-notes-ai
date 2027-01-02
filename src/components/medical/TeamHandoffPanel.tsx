import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useUiTranslation } from '@/hooks/useUiTranslation';
import { changeHandoff, handoffOptions, readHandoffs, readHandoff, type HandoffOptions, type HandoffPage, type TaskHandoff } from '@/lib/taskHandoffs';

export function TeamHandoffPanel({initialTaskId,initialHandoffId,coverage}:{initialTaskId?:string;initialHandoffId?:string;coverage?:{practiceId:string;assigneeId:string;version:number}}={}) {
  const { user } = useAuth(); const ui = useUiTranslation();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const [result, setResult] = useState<{ owner: string; page: HandoffPage; options: HandoffOptions } | null>(null);
  const [editing, setEditing] = useState<TaskHandoff | null>(null), [task, setTask] = useState(''), [member, setMember] = useState('');
  const [title, setTitle] = useState(''), [instructions, setInstructions] = useState(''), [due, setDue] = useState(''), [confirmed, setConfirmed] = useState(false);
  const epoch = useRef(0), retry = useRef<{ signature: string; id: string } | null>(null);
  const invalidate = useCallback(() => { epoch.current++; }, []);
  const current = result?.owner === user?.id ? result : null;
  const coverageMember = coverage ? `${coverage.practiceId}:${coverage.assigneeId}` : '';
  useEffect(()=>{if(coverageMember)setMember(coverageMember);},[coverageMember]);
  const reset = () => { setEditing(null); setTask(''); setMember(''); setTitle(''); setInstructions(''); setDue(''); setConfirmed(false); };
  useEffect(() => { invalidate(); setResult(null); reset(); setTask(initialTaskId ?? ''); setOpen(Boolean(initialTaskId||initialHandoffId)); return invalidate; }, [user?.id, initialTaskId,initialHandoffId,invalidate]);
  const load = async (cursor?: string | null) => {
    if (!user) return;
    const mine = ++epoch.current; setBusy(true); setFailed(false); setResult(null);
    const [page, options] = await Promise.all([initialHandoffId?readHandoff(initialHandoffId):readHandoffs(cursor), handoffOptions(initialTaskId)]);
    if (mine !== epoch.current) return;
    setBusy(false);
    if (page.error || options.error || !page.data || !options.data) { setFailed(true); return; }
    setResult({ owner: user.id, page: page.data, options: options.data });
  };
  useEffect(() => { if (open) void load(); return invalidate;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, user?.id, invalidate]);
  const mutate = async (action: string, body: Record<string, unknown>) => {
    if (!user || busy) return;
    const mine = epoch.current;
    const signature = JSON.stringify({ owner: user.id, action, body });
    if (retry.current?.signature !== signature) retry.current = { signature, id: crypto.randomUUID() };
    setBusy(true); setFailed(false);
    const outcome = await changeHandoff(action, { ...body, mutationId: retry.current.id });
    if (mine !== epoch.current) return;
    setBusy(false);
    if (outcome.error || !outcome.data) { setFailed(true); return; }
    reset(); await load();
  };
  const reassign = (row: TaskHandoff) => { setEditing(row); setTask(row.taskId); setMember(coverage?`${coverage.practiceId}:${coverage.assigneeId}`:`${row.practiceId}:${row.assigneeId ?? ''}`); setTitle(row.title); setInstructions(row.instructions); setDue(row.dueDate ?? ''); setConfirmed(false); };
  return <details className="rounded border p-4 space-y-3" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">{ui('Clinic team handoffs')}</summary>
    <p className="text-xs text-muted-foreground">{ui('Only the shared instructions go to the assigned colleague. A handoff does not grant chart access, place an order, contact a patient, or complete the clinical task.')}</p>
    <Button variant="outline" size="sm" aria-label={ui('Refresh team handoffs')} disabled={busy} onClick={() => void load()}>{ui('Refresh')}</Button>
    {busy && <p role="status">{ui('Loading team handoffs…')}</p>}
    {failed && <p role="alert">{ui('Handoff was not confirmed. Your inputs remain here. Reload or retry before continuing.')}</p>}
    {current && <>
      {!current.page.items.length && <p>{ui('No handoffs on this page.')}</p>}
      <ul className="space-y-2">{current.page.items.map(row => <li key={row.id} className="rounded border p-3 space-y-2">
        <p className="font-medium" translate="no">{row.title}</p><p className="whitespace-pre-wrap" translate="no">{row.instructions}</p>
        <p className="text-xs">{row.state === 'assigned' ? ui('Handoff assigned') : row.state === 'acknowledged' ? ui('Handoff acknowledged') : row.state === 'needs_attention' ? ui('Clinician attention requested') : row.state === 'submitted' ? ui('Ready for clinician confirmation') : row.state === 'accepted' ? ui('Handoff accepted') : ui('Handoff cancelled')}
          {row.dueDate && ` · ${row.dueDate}`}{row.overdue && ` · ${ui('Overdue')}`}</p>
        {row.isOwner && !row.sourceCurrent && <p role="status">{ui('Source task changed. Staff access is paused; check the task before assigning again.')}</p>}
        <div className="flex flex-wrap gap-2">
          {row.isOwner ? <>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => reassign(row)}>{ui('Reassign handoff')}</Button>
            {row.state === 'submitted' && <Button size="sm" disabled={busy} onClick={() => void mutate('accept', { id: row.id, version: row.version })}>{ui('Accept staff handoff')}</Button>}
            {row.state !== 'cancelled' && <Button size="sm" variant="outline" disabled={busy} onClick={() => void mutate('cancel', { id: row.id, version: row.version })}>{ui('Cancel handoff')}</Button>}
          </> : <>
            {row.state === 'assigned' && <Button size="sm" disabled={busy} onClick={() => void mutate('acknowledge', { id: row.id, version: row.version })}>{ui('Acknowledge handoff')}</Button>}
            {['assigned','acknowledged','needs_attention'].includes(row.state) && <Button size="sm" variant="outline" disabled={busy} onClick={() => void mutate('needs_attention', { id: row.id, version: row.version })}>{ui('Request clinician attention')}</Button>}
            {['acknowledged','needs_attention'].includes(row.state) && <Button size="sm" disabled={busy} onClick={() => void mutate('submit', { id: row.id, version: row.version })}>{ui('Report ready for confirmation')}</Button>}
          </>}
        </div>
      </li>)}</ul>
      {current.page.nextCursor && <Button size="sm" variant="outline" disabled={busy} onClick={() => void load(current.page.nextCursor)}>{ui('Next page')}</Button>}
      {current.options.members.length > 0 && current.options.tasks.length > 0 ? <fieldset disabled={busy} className="border rounded p-3 space-y-2">
        <legend>{ui('Assign a task handoff')}</legend>
        <label className="block">{ui('Source task')}<select className="block w-full border rounded p-1" value={task} onChange={event => { setTask(event.target.value); setEditing(null); setConfirmed(false); }}>
          <option value="">{ui('Choose a task')}</option>{editing && !current.options.tasks.some(item => item.id === task) && <option value={task}>{editing.title}</option>}
          {current.options.tasks.map(item => <option key={item.id} value={item.id}>{item.patient_name} — {item.title}</option>)}</select></label>
        <label className="block">{ui('Assigned colleague')}<select disabled={Boolean(coverage)} className="block w-full border rounded p-1" value={coverage?`${coverage.practiceId}:${coverage.assigneeId}`:member} onChange={event => { setMember(event.target.value); setConfirmed(false); }}>
          <option value="">{ui('Choose an existing colleague')}</option>{current.options.members.map(item => <option key={`${item.practice_id}:${item.user_id}`} value={`${item.practice_id}:${item.user_id}`}>{item.practice_name} — {item.display_name}</option>)}</select></label>
        <label className="block">{ui('Shared handoff title')}<input className="block border rounded p-1 w-full" maxLength={180} value={title} onChange={event => { setTitle(event.target.value); setConfirmed(false); }} /></label>
        <label className="block">{ui('Instructions shared with this colleague')}<textarea className="block border rounded p-1 w-full" maxLength={3000} value={instructions} onChange={event => { setInstructions(event.target.value); setConfirmed(false); }} /></label>
        <label className="block">{ui('Handoff due date')}<input type="date" className="ml-2 border rounded p-1" value={due} onChange={event => {setDue(event.target.value);setConfirmed(false);}} /></label>
        <label className="block"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> {ui('I checked what will be shared with this colleague.')}</label>
        <Button size="sm" disabled={!confirmed || !task || (!member&&!coverage) || !title.trim()} onClick={() => void mutate('assign', {
          taskId: task, practiceId: coverage?.practiceId??member.split(':')[0], assigneeId: coverage?.assigneeId??member.split(':')[1], title, instructions, dueDate: due || null,
          ...(coverage?{coverageVersion:coverage.version}:{}),
          version: editing?.version ?? 0, ...(editing ? { id: editing.id } : {}),
        })}>{ui('Assign handoff')}</Button>
      </fieldset> : <p className="text-xs">{ui('Assigning needs an open task and an existing active colleague in your practice. Practice membership is managed separately.')}</p>}
      {current.options.limited && <p>{ui('The task or colleague list is limited. This is not a complete clinic worklist.')}</p>}
    </>}
  </details>;
}
