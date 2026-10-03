import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';

describe('explicit clinic task handoffs with real restricted Postgres', { skip: !process.env.DATABASE_URL }, () => {
  let db: typeof import('../db.js'), service: typeof import('./task-handoffs.js'), api: Server;
  let base = '', token = '';
  const doctor = { userId: randomUUID(), email: `${randomUUID()}@test.local` };
  const staff = { userId: randomUUID(), email: `${randomUUID()}@test.local` };
  const colleague = { userId: randomUUID(), email: `${randomUUID()}@test.local` };
  const outsider = { userId: randomUUID(), email: `${randomUUID()}@test.local` };
  const patient = randomUUID(), otherPatient = randomUUID(), practice = randomUUID();
  type Item = { id: string; taskId: string; version: number; state: string; title: string; instructions: string; sourceCurrent: boolean };
  const action = async (actor: typeof doctor, operation: string, body: Record<string, unknown>) =>
    await service.taskHandoffAction(actor, operation, body) as { item: Item };
  const list = async (actor: typeof doctor, cursor?: string) =>
    await service.taskHandoffAction(actor, 'list', cursor ? { cursor } : {}) as { items: Item[]; nextCursor: string | null };
  const task = async () => (await db.withActor(doctor, tx => tx.query<{ id: string }>(
    "INSERT INTO public.tasks(physician_id,patient_id,title,patient_name) VALUES($1,$2,'Private clinical task','Private name') RETURNING id", [doctor.userId, patient]))).rows[0]!.id;
  const assignment = (taskId: string) => ({ taskId, practiceId: practice, assigneeId: staff.userId,
    title: 'Shared synthetic request', instructions: 'Only these instructions were shared.', dueDate: '2025-01-01', version: 0, mutationId: randomUUID() });
  const create = async () => { const body = assignment(await task()); return { body, row: (await action(doctor, 'assign', body)).item }; };
  before(async () => {
    db = await import('../db.js'); service = await import('./task-handoffs.js');
    const { buildApp } = await import('../app.js'), { issueAccessToken } = await import('../auth/tokens.js');
    await db.withoutActor(async tx => {
      for (const actor of [doctor, staff, colleague, outsider]) await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [actor.userId, actor.email]);
      for (const id of [patient, otherPatient]) await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Handoff')", [id, doctor.userId]);
      await tx.query("INSERT INTO public.practices(id,name) VALUES($1,'Synthetic practice')", [practice]);
      for (const actor of [doctor, staff, colleague]) await tx.query('INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,$3,true)',
        [practice, actor.userId, actor === doctor ? 'provider' : 'staff']);
    });
    token = await issueAccessToken(doctor); api = createServer(buildApp());
    await new Promise<void>(resolve => api.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });
  after(async () => {
    if (api) await new Promise<void>(resolve => api.close(() => resolve()));
    if (!db) return;
    await db.withoutActor(async tx => {
      await tx.query("SET LOCAL app.allow_destructive_purge='on'");
      await tx.query('DELETE FROM public.tasks WHERE physician_id=$1', [doctor.userId]);
      await tx.query('DELETE FROM public.patients WHERE physician_id=$1', [doctor.userId]);
      await tx.query('DELETE FROM public.practices WHERE id=$1', [practice]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[doctor.userId, staff.userId, colleague.userId, outsider.userId]]);
    });
    await db.pool.end(); if (db.adminPool !== db.pool) await db.adminPool.end();
  });
  it('actually runs as a non-superuser, non-BYPASSRLS API role', async () => {
    const row = (await db.pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];
    assert.equal(row.rolsuper, false); assert.equal(row.rolbypassrls, false);
  });
  it('shares only explicit fields with the one colleague, not the chart or source task', async () => {
    const { row } = await create();
    const shared = (await list(staff)).items.find(item => item.id === row.id)!;
    assert.equal(shared.instructions, 'Only these instructions were shared.');
    assert.ok(!JSON.stringify(shared).includes('Private')); assert.ok(!('patientId' in shared));
    assert.equal((await list(outsider)).items.length, 0); assert.equal((await list(colleague)).items.length, 0);
    const chart = await db.withActor(staff, tx => tx.query('SELECT id FROM public.patients WHERE id=$1', [patient]));
    assert.equal(chart.rowCount, 0);
    const update = await db.withActor(staff, tx => tx.query("UPDATE public.tasks SET status='completed' WHERE id=$1", [row.taskId]));
    assert.equal(update.rowCount, 0);
  });
  it('requires acknowledgment, allows escalation and submission, and leaves completion to the clinician', async () => {
    const { row } = await create();
    await assert.rejects(action(staff, 'submit', { id: row.id, version: row.version, mutationId: randomUUID() }), { status: 409 });
    let next = (await action(staff, 'acknowledge', { id: row.id, version: row.version, mutationId: randomUUID() })).item;
    next = (await action(staff, 'needs_attention', { id: row.id, version: next.version, mutationId: randomUUID() })).item;
    assert.equal(next.state, 'needs_attention');
    next = (await action(staff, 'submit', { id: row.id, version: next.version, mutationId: randomUUID() })).item;
    await assert.rejects(action(staff, 'accept', { id: row.id, version: next.version, mutationId: randomUUID() }), { status: 409 });
    next = (await action(doctor, 'accept', { id: row.id, version: next.version, mutationId: randomUUID() })).item;
    assert.equal(next.state, 'accepted');
    const original = (await db.withActor(doctor, tx => tx.query('SELECT status FROM public.tasks WHERE id=$1', [row.taskId]))).rows[0];
    assert.equal(original.status, 'pending');
    const events = await db.withActor(doctor, tx => tx.query('SELECT action FROM public.task_handoff_events WHERE handoff_id=$1 ORDER BY version', [row.id]));
    assert.deepEqual(events.rows.map(event => event.action), ['assign', 'acknowledge', 'needs_attention', 'submit', 'accept']);
  });
  it('replays the last identical mutation without a second event and refuses stale or changed retries', async () => {
    const { row, body } = await create();
    assert.equal((await action(doctor, 'assign', body)).item.version, 1);
    await assert.rejects(action(doctor, 'assign', { ...body, title: 'Changed payload' }), { status: 409 });
    const mutation = { id: row.id, version: row.version, mutationId: randomUUID() };
    const first = (await action(staff, 'acknowledge', mutation)).item;
    assert.equal((await action(staff, 'acknowledge', mutation)).item.version, first.version);
    await assert.rejects(action(staff, 'needs_attention', { ...mutation, mutationId: randomUUID() }), { status: 409 });
    assert.equal((await db.withActor(doctor, tx => tx.query('SELECT * FROM public.task_handoff_events WHERE handoff_id=$1', [row.id]))).rowCount, 2);
  });
  it('rejects unrelated practices, self-assignment and unauthenticated or generic access', async () => {
    const body = assignment(await task());
    await assert.rejects(action(doctor, 'assign', { ...body, assigneeId: outsider.userId }), { status: 403 });
    await assert.rejects(action(doctor, 'assign', { ...body, assigneeId: doctor.userId }), { status: 400 });
    await assert.rejects(action(staff, 'assign', { ...body, assigneeId: colleague.userId }), { status: 404 });
    assert.equal((await fetch(`${base}/clinical/task-handoffs/list`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
    assert.equal((await fetch(`${base}/data/task_handoffs?select=*`, { headers: { Authorization: `Bearer ${token}` } })).status, 403);
  });
  it('revokes the former assignee on reassign and prevents a delayed first assignment overwriting it', async () => {
    const { row, body } = await create();
    const next = (await action(doctor, 'assign', { ...body, id: row.id, version: row.version, assigneeId: colleague.userId, mutationId: randomUUID() })).item;
    assert.equal((await list(staff)).items.some(item => item.id === row.id), false);
    assert.equal((await list(colleague)).items.some(item => item.id === row.id), true);
    await assert.rejects(action(doctor, 'assign', body), { status: 409 });
    await assert.rejects(action(staff, 'acknowledge', { id: row.id, version: next.version, mutationId: randomUUID() }), { status: 404 });
  });
  it('pauses staff access after source edits, and re-sharing captures the exact new source version', async () => {
    const { row, body } = await create();
    await db.withActor(doctor, tx => tx.query("UPDATE public.tasks SET title='Changed private task' WHERE id=$1", [row.taskId]));
    assert.equal((await list(staff)).items.some(item => item.id === row.id), false);
    assert.equal((await list(doctor)).items.find(item => item.id === row.id)!.sourceCurrent, false);
    await assert.rejects(action(staff, 'acknowledge', { id: row.id, version: 1, mutationId: randomUUID() }), { status: 404 });
    await action(doctor, 'assign', { ...body, id: row.id, version: 1, mutationId: randomUUID() });
    assert.equal((await list(staff)).items.some(item => item.id === row.id), true);
  });
  it('membership removal revokes access and archived charts cannot receive new handoffs', async () => {
    const { row } = await create();
    await db.withoutActor(tx => tx.query('UPDATE public.practice_members SET is_active=false WHERE practice_id=$1 AND user_id=$2', [practice, staff.userId]));
    try { assert.equal((await list(staff)).items.length, 0); await assert.rejects(action(staff, 'acknowledge', { id: row.id, version: 1, mutationId: randomUUID() }), { status: 404 }); }
    finally { await db.withoutActor(tx => tx.query('UPDATE public.practice_members SET is_active=true WHERE practice_id=$1 AND user_id=$2', [practice, staff.userId])); }
    await db.withActor(doctor, tx => tx.query('UPDATE public.patients SET archived_at=now() WHERE id=$1', [patient]));
    try { await assert.rejects(action(doctor, 'assign', assignment(row.taskId)), { status: 404 }); assert.equal((await list(staff)).items.length, 0); }
    finally { await db.withActor(doctor, tx => tx.query('UPDATE public.patients SET archived_at=NULL WHERE id=$1', [patient])); }
  });
  it('refuses generic private-field writes and immutable event edits', async () => {
    const { row } = await create();
    await assert.rejects(db.withActor(doctor, tx => tx.query("UPDATE public.task_handoffs SET instructions='Unreviewed change' WHERE id=$1", [row.id])), { code: '42501' });
    await assert.rejects(db.withActor(staff, async tx => { await tx.query("SET LOCAL app.task_handoff_write='on'");
      await tx.query("UPDATE public.task_handoffs SET title='Staff changed clinical scope',version=version+1 WHERE id=$1", [row.id]); }), { code: '42501' });
    await assert.rejects(db.withActor(doctor, tx => tx.query("UPDATE public.task_handoff_events SET action='accept' WHERE handoff_id=$1", [row.id])), { code: '42501' });
    await assert.rejects(db.withActor(doctor, tx => tx.query('DELETE FROM public.task_handoff_events WHERE handoff_id=$1', [row.id])), { code: '42501' });
  });
  it('reparenting invalidates the old patient-bound handoff and task deletion cascades its events', async () => {
    const { row } = await create();
    await db.withActor(doctor, tx => tx.query('UPDATE public.tasks SET patient_id=$2 WHERE id=$1', [row.taskId, otherPatient]));
    assert.equal((await list(doctor)).items.some(item => item.id === row.id), false);
    const another = await create();
    await db.withActor(doctor, tx => tx.query('DELETE FROM public.tasks WHERE id=$1', [another.row.taskId]));
    assert.equal((await db.withActor(doctor, tx => tx.query('SELECT id FROM public.task_handoff_events WHERE handoff_id=$1', [another.row.id]))).rowCount, 0);
  });
  it('account purge removes a colleague reference without deleting the clinician record', async () => {
    const former = { userId: randomUUID(), email: `${randomUUID()}@test.local` };
    await db.withoutActor(async tx => {
      await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [former.userId, former.email]);
      await tx.query("INSERT INTO public.practice_members(practice_id,user_id,role,is_active) VALUES($1,$2,'staff',true)", [practice, former.userId]);
    });
    const body = { ...assignment(await task()), assigneeId: former.userId }, row = (await action(doctor, 'assign', body)).item;
    await db.withoutActor(async tx => { await tx.query("SET LOCAL app.allow_destructive_purge='on'"); await tx.query('DELETE FROM public.users WHERE id=$1', [former.userId]); });
    const remaining = (await list(doctor)).items.find(item => item.id === row.id)!;
    assert.equal(remaining.state, 'cancelled'); assert.equal(remaining.version, 2); assert.equal(remaining.instructions, body.instructions);
  });
  it('validates an exact active colleague even beyond the bounded options list', async () => {
    const last = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const ids = [...Array.from({ length: 201 }, () => randomUUID()), last];
    await db.withoutActor(async tx => {
      await tx.query("INSERT INTO public.users(id,email,email_confirmed_at) SELECT value,value::text||'@test.local',now() FROM unnest($1::uuid[]) value", [ids]);
      await tx.query("INSERT INTO public.practice_members(practice_id,user_id,role,is_active) SELECT $2,value,'staff',true FROM unnest($1::uuid[]) value", [ids, practice]);
    });
    try {
      const options = await service.taskHandoffAction(doctor, 'options', {}) as { members: Array<{ user_id: string }>; limited: boolean };
      assert.equal(options.members.length, 200); assert.equal(options.limited, true); assert.ok(!options.members.some(member => member.user_id === last));
      assert.equal((await action(doctor, 'assign', { ...assignment(await task()), assigneeId: last })).item.state, 'assigned');
    } finally { await db.withoutActor(async tx => { await tx.query("SET LOCAL app.allow_destructive_purge='on'"); await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [ids]); }); }
  });
});
