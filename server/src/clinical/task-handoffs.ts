import { createHash } from 'node:crypto';
import type { Express } from 'express';
import { authenticate, limiter } from '../middleware.js';
import { withActor, type Actor, type Executor } from '../db.js';
import { uuid } from '../instructions/shared.js';
export class TaskHandoffError extends Error { constructor(public status: number, message: string) { super(message); } }
interface Handoff {
  id: string; task_id: string; physician_id: string; patient_id: string | null; practice_id: string; assignee_id: string | null;
  title: string; instructions: string; due_date: string | null; state: string; version: number; source_updated_at: Date;
  mutation_id: string; mutation_hash: string; created_at: Date; updated_at: Date;
  source_current?: boolean;
}
const date = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
export function handoffTransition(state: string, action: string, owner: boolean): string {
  if (owner && action === 'cancel') return 'cancelled';
  if (owner && action === 'accept' && state === 'submitted') return 'accepted';
  if (!owner && ['assigned', 'acknowledged', 'needs_attention'].includes(state)) {
    if (action === 'acknowledge') return 'acknowledged';
    if (action === 'needs_attention') return 'needs_attention';
    if (action === 'submit' && state !== 'assigned') return 'submitted';
  }
  throw new TaskHandoffError(409, 'This handoff action is not available. Reload its current state.');
}
const present = (row: Handoff, actor: Actor) => ({ id: row.id, taskId: row.task_id, title: row.title, instructions: row.instructions,
  practiceId: row.practice_id, assigneeId: row.assignee_id, dueDate: row.due_date, state: row.state, version: row.version,
  // A colleague cannot select the source task under RLS; visibility itself
  // proves its current binding. Only the owner gets source-change warnings.
  isOwner: row.physician_id === actor.userId, sourceCurrent: row.physician_id === actor.userId ? row.source_current ?? true : true,
  createdAt: row.created_at, updatedAt: row.updated_at });
async function bind(tx: Executor, actor: Actor) {
  // Dedicated definer helpers always receive an authenticated DB context,
  // including installations that deliberately disable generic data RLS.
  await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: actor.userId, role: 'authenticated' })]);
}
export async function taskHandoffAction(actor: Actor, action: string, body: Record<string, unknown>) {
  if (action === 'options') return withActor(actor, async tx => {
    if (body.taskId !== undefined && !uuid(body.taskId)) throw new TaskHandoffError(400, 'Invalid task');
    await bind(tx, actor);
    const members = (await tx.query('SELECT * FROM public.task_handoff_members()')).rows;
    const tasks = (await tx.query(`SELECT t.id,t.title,t.patient_name FROM public.tasks t LEFT JOIN public.patients p ON p.id=t.patient_id
      WHERE t.physician_id=$1 AND t.status NOT IN ('completed','cancelled')
        AND (t.patient_id IS NULL OR (p.physician_id=$1 AND p.archived_at IS NULL)) ORDER BY (t.id=$2::uuid) DESC,t.created_at DESC,t.id DESC LIMIT 101`, [actor.userId,body.taskId??null])).rows;
    return { members: members.slice(0, 200), tasks: tasks.slice(0, 100), limited: members.length > 200 || tasks.length > 100 };
  });
  if (action === 'list' || action === 'read') return withActor(actor, async tx => {
    await bind(tx, actor);
    if (body.cursor !== undefined && !uuid(body.cursor)) throw new TaskHandoffError(400, 'Invalid handoff cursor');
    if(action==='read' && !uuid(body.id))throw new TaskHandoffError(400,'Handoff identity is required');
    const rows = (await tx.query<Handoff>(`SELECT h.*,EXISTS(SELECT 1 FROM public.tasks t LEFT JOIN public.patients p ON p.id=t.patient_id
      WHERE t.id=h.task_id AND t.updated_at=h.source_updated_at AND t.physician_id=h.physician_id
        AND t.patient_id IS NOT DISTINCT FROM h.patient_id AND t.status NOT IN ('completed','cancelled')
        AND (t.patient_id IS NULL OR (p.physician_id=h.physician_id AND p.archived_at IS NULL))) AND public.clinic_link_current(h.task_id) AS source_current
      FROM public.task_handoffs h WHERE (h.physician_id=$1 OR h.assignee_id=$1)
      AND public.task_handoff_visible(h.id) AND ($2::uuid IS NULL OR h.id<$2::uuid) AND ($3::uuid IS NULL OR h.id=$3) ORDER BY h.id DESC LIMIT 21`, [actor.userId, body.cursor ?? null,action==='read'?body.id:null])).rows;
    const items = rows.slice(0, 20);
    const today = (await tx.query<{ day: string }>("SELECT (now() AT TIME ZONE current_setting('app.clinic_time_zone'))::date AS day")).rows[0]!.day;
    return { items: items.map(row => ({ ...present(row, actor), overdue: Boolean(row.due_date && row.due_date < today && !['accepted','cancelled'].includes(row.state)) })), nextCursor: rows.length > 20 ? items.at(-1)!.id : null };
  });
  if (!['assign', 'acknowledge', 'needs_attention', 'submit', 'accept', 'cancel'].includes(action)
    || !uuid(body.mutationId) || !Number.isSafeInteger(body.version) || Number(body.version) < 0) throw new TaskHandoffError(400, 'Invalid handoff action, version or mutation identity');
  const hash = createHash('sha256').update(JSON.stringify({ action, body })).digest('hex');
  return withActor(actor, async tx => {
    await bind(tx, actor);
    await tx.query("SELECT set_config('app.task_handoff_write','on',true)");
    let row: Handoff | undefined;
    if (action === 'assign') {
      if (!uuid(body.taskId) || !uuid(body.practiceId) || !uuid(body.assigneeId) || body.assigneeId === actor.userId
        || typeof body.title !== 'string' || !body.title.trim() || body.title.length > 180 || body.title.includes('\0')
        || typeof body.instructions !== 'string' || body.instructions.length > 3000 || body.instructions.includes('\0')
        || (body.dueDate !== null && !date(body.dueDate))) throw new TaskHandoffError(400, 'Choose a task, existing colleague, shared instructions and valid date.');
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`task-handoff:${body.taskId}`]);
      // Preserve PostgreSQL microseconds: a JS Date silently truncates them
      // and would make the source snapshot fail its equality guard.
      const task = (await tx.query<{ id: string; patient_id: string | null; updated_at: string }>(`SELECT t.id,t.patient_id,t.updated_at::text AS updated_at FROM public.tasks t
        LEFT JOIN public.patients p ON p.id=t.patient_id WHERE t.id=$1 AND t.physician_id=$2 AND t.status NOT IN ('completed','cancelled')
        AND (t.patient_id IS NULL OR (p.physician_id=$2 AND p.archived_at IS NULL)) FOR SHARE OF t`, [body.taskId, actor.userId])).rows[0];
      if (!task) throw new TaskHandoffError(404, 'Active task not found');
      if(!(await tx.query('SELECT public.clinic_link_current($1) AS current',[task.id])).rows[0]?.current)throw new TaskHandoffError(409,'The linked source changed. Review and refresh it in the clinic inbox before sharing.');
      const member = (await tx.query<{ eligible: boolean }>('SELECT public.task_handoff_eligible($1,$2) AS eligible', [body.practiceId, body.assigneeId])).rows[0]?.eligible;
      if (!member) throw new TaskHandoffError(403, 'Choose an active colleague in your practice');
      if(body.coverageVersion!==undefined){
        if(!Number.isSafeInteger(body.coverageVersion))throw new TaskHandoffError(400,'Invalid coverage version');
        const coverage=(await tx.query(`SELECT version FROM public.clinic_work_coverage WHERE physician_id=$1 AND backup_id=$2 AND practice_id=$3
          AND enabled AND response='accepted' AND ends_on>=public.clinic_today() AND version=$4 FOR SHARE`,[actor.userId,body.assigneeId,body.practiceId,body.coverageVersion])).rows[0];
        if(!coverage)throw new TaskHandoffError(409,'Coverage changed. Reload the coverage checklist before sharing.');
      }
      row = (await tx.query<Handoff>('SELECT * FROM public.task_handoffs WHERE task_id=$1 AND physician_id=$2 FOR UPDATE', [body.taskId, actor.userId])).rows[0];
      if (row && row.mutation_id === body.mutationId) {
        if (row.mutation_hash !== hash) throw new TaskHandoffError(409, 'Mutation ID has already been used');
        return { item: present(row, actor) };
      }
      if (row ? row.id !== body.id || row.version !== body.version : body.version !== 0 || body.id !== undefined) throw new TaskHandoffError(409, 'Handoff changed. Reload before assigning.');
      row = (await tx.query<Handoff>(`INSERT INTO public.task_handoffs(task_id,physician_id,patient_id,practice_id,assignee_id,title,instructions,due_date,state,source_updated_at,mutation_id,mutation_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,'assigned',$9,$10,$11)
        ON CONFLICT(task_id) DO UPDATE SET practice_id=EXCLUDED.practice_id,assignee_id=EXCLUDED.assignee_id,title=EXCLUDED.title,
          instructions=EXCLUDED.instructions,due_date=EXCLUDED.due_date,state='assigned',source_updated_at=EXCLUDED.source_updated_at,
          version=task_handoffs.version+1,mutation_id=EXCLUDED.mutation_id,mutation_hash=EXCLUDED.mutation_hash RETURNING *`,
      [task.id, actor.userId, task.patient_id, body.practiceId, body.assigneeId, body.title.trim(), body.instructions.trim(), body.dueDate, task.updated_at, body.mutationId, hash])).rows[0]!;
    } else {
      if (!uuid(body.id)) throw new TaskHandoffError(400, 'Handoff identity is required');
      row = (await tx.query<Handoff>(`SELECT * FROM public.task_handoffs WHERE id=$1 AND (physician_id=$2 OR assignee_id=$2)
        AND public.task_handoff_visible(id) FOR UPDATE`, [body.id, actor.userId])).rows[0];
      if (!row) throw new TaskHandoffError(404, 'Handoff not found or access was revoked');
      if(action!=='cancel' && !(await tx.query('SELECT public.clinic_link_current($1) AS current',[row.task_id])).rows[0]?.current)throw new TaskHandoffError(409,'The linked source changed. Review and refresh it in the clinic inbox before continuing.');
      if (row.mutation_id === body.mutationId) {
        if (row.mutation_hash !== hash) throw new TaskHandoffError(409, 'Mutation ID has already been used');
        return { item: present(row, actor) };
      }
      if (row.version !== body.version) throw new TaskHandoffError(409, 'Handoff changed. Reload before continuing.');
      const state = handoffTransition(row.state, action, row.physician_id === actor.userId);
      row = (await tx.query<Handoff>(`UPDATE public.task_handoffs SET state=$3,version=version+1,mutation_id=$4,mutation_hash=$5
        WHERE id=$1 AND (physician_id=$2 OR assignee_id=$2) RETURNING *`, [row.id, actor.userId, state, body.mutationId, hash])).rows[0]!;
    }
    await tx.query(`INSERT INTO public.task_handoff_events(handoff_id,physician_id,patient_id,actor_id,action,version) VALUES($1,$2,$3,$4,$5,$6)`,
      [row.id, row.physician_id, row.patient_id, actor.userId, action, row.version]);
    await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id,new_values)
      VALUES($1,$1,'update','task_handoffs',$2,$3,$4::jsonb)`, [actor.userId, row.id, row.physician_id === actor.userId ? row.patient_id : null,
      JSON.stringify({ event: 'task-handoff', operation: action, version: row.version })]);
    return { item: present(row, actor) };
  });
}
export function taskHandoffRoutes(app: Express) {
  app.post('/clinical/task-handoffs/:action', authenticate, limiter(60, 60_000), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(await taskHandoffAction(req.actor, String(req.params.action), req.body ?? {})); }
    catch (error) {
      if (error instanceof TaskHandoffError) return res.status(error.status).json({ error: error.message });
      req.log.error('task handoff could not be confirmed');
      res.status(409).json({ error: 'Task handoff could not be confirmed. Reload its source and current state.' });
    }
  });
}
