import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { letterInput } from './validation.js';

describe('letter input bounds', () => {
  const value = { id: randomUUID(), patientId: randomUUID(), kind: 'work_note', title: 'Synthetic note', text: 'Exact text', fileName: 'note.txt', recipient: '' };
  it('refuses blank/oversized clinical text, path traversal, and extra fields', () => {
    assert.equal(letterInput.safeParse(value).success, true);
    for (const patch of [{ text: ' ' }, { text: 'x'.repeat(100001) }, { fileName: '../note.txt' }, { patientName: 'Untrusted identity' }, { kind: 'prescription' }])
      assert.equal(letterInput.safeParse({ ...value, ...patch }).success, false);
  });
});

describe('immutable chart letters under real RLS', { skip: !process.env.DATABASE_ADMIN_URL }, () => {
  let db: typeof import('../db.js');
  let action: typeof import('./service.js').letterAction;
  const physicianId = randomUUID(), otherId = randomUUID(), patientId = randomUUID(), keepId = randomUUID();
  const actor = { userId: physicianId, email: `letter-${physicianId}@test.local` };
  const other = { userId: otherId, email: `letter-${otherId}@test.local` };
  const value = { id: randomUUID(), patientId, kind: 'referral_letter', title: 'Synthetic referral',
    text: 'Exact edited letter\r\n私人内容\nFinal line.  ', fileName: 'referral.txt', recipient: 'Synthetic specialist' };
  before(async () => {
    db = await import('../db.js'); action = (await import('./service.js')).letterAction;
    await db.withoutActor(async tx => {
      await tx.query('INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now()),($3,$4,now())', [physicianId, actor.email, otherId, other.email]);
      await tx.query("INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'Synthetic','Letter'),($3,$2,'Keep','Chart')", [patientId, physicianId, keepId]);
    });
  });
  after(async () => {
    await db.withoutActor(async tx => {
      await tx.query("SELECT set_config('app.allow_destructive_purge','on',true)");
      await tx.query('DELETE FROM public.chart_letters WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.patients WHERE physician_id=$1', [physicianId]);
      await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[physicianId, otherId]]);
    });
    await db.pool.end(); if (db.adminPool !== db.pool) await db.adminPool.end();
  });
  it('stores exact bytes with server identity/hash and retries without duplicates', async () => {
    const row = await action(actor, 'save', value);
    assert.equal(row.text, value.text);
    assert.equal(row.patient_name, 'Synthetic Letter');
    assert.equal(row.content_hash, createHash('sha256').update(value.text).digest('hex'));
    assert.equal((await action(actor, 'save', value)).id, row.id);
    await assert.rejects(action(actor, 'save', { ...value, text: 'Different text' }), { status: 409 });
    const audit = (await db.withActor(actor, tx => tx.query('SELECT new_values FROM public.audit_logs WHERE record_id=$1', [row.id]))).rows;
    assert.equal(audit.length, 1);
    assert.ok(!JSON.stringify(audit).includes('Exact edited'));
    assert.ok(!JSON.stringify(audit).includes('Synthetic specialist'));
  });
  it('denies other clinicians, unrelated charts, generic access and direct edits/deletes', async () => {
    for (const operation of ['get', 'list', 'save']) await assert.rejects(action(other, operation, value), { status: 404 });
    await assert.rejects(action(actor, 'get', { patientId: keepId, id: value.id }), { status: 404 });
    assert.equal((await db.withActor(other, tx => tx.query('SELECT id FROM public.chart_letters'))).rowCount, 0);
    await assert.rejects(db.withActor(actor, tx => tx.query('UPDATE public.chart_letters SET text=$2 WHERE id=$1', [value.id, 'Changed'])));
    await assert.rejects(db.withActor(actor, tx => tx.query('DELETE FROM public.chart_letters WHERE id=$1', [value.id])));
    const { registeredTables } = await import('../authz/policies.js');
    assert.ok(!registeredTables().includes('chart_letters'));
  });
  it('lists bounded metadata pages without dropping rows sharing a timestamp', async () => {
    await db.withActor(actor, tx => tx.query(`INSERT INTO public.chart_letters(id,physician_id,patient_id,patient_name,kind,title,text,file_name,recipient,content_hash)
      SELECT gen_random_uuid(),$1,$2,'Synthetic Letter','work_note','Pagination fixture','Private text','note.txt','','' FROM generate_series(1,52)`, [physicianId, patientId]));
    const first = await action(actor, 'list', { patientId });
    assert.equal(first.items.length, 50); assert.ok(first.next);
    assert.ok(!('text' in first.items[0]));
    const second = await action(actor, 'list', { patientId, before: first.next });
    assert.equal(second.items.length, 3); assert.equal(second.next, null);
    assert.equal(new Set([...first.items, ...second.items].map(row => row.id)).size, 53);
  });
  it('includes a work note whose seen-on day is in range when it was saved on another day', async () => {
    const seenLater = randomUUID();
    const savedThatDay = randomUUID();
    const otherDay = randomUUID();
    await db.withActor(actor, tx => tx.query(
      `INSERT INTO public.chart_letters(id,physician_id,patient_id,patient_name,kind,title,text,file_name,recipient,content_hash,created_at,fields)
       VALUES
       ($1,$2,$3,'Synthetic Letter','work_note','Seen later','Private later','n.txt','','', '2026-10-02T16:00:00Z', '{"seenOn":"2026-09-20"}'),
       ($4,$2,$3,'Synthetic Letter','work_note','Saved that day','Private then','n.txt','','', '2026-09-20T16:00:00Z', '{}'),
       ($5,$2,$3,'Synthetic Letter','work_note','Other day','Private other','n.txt','','', '2026-10-02T16:00:00Z', '{"seenOn":"2026-08-01"}')`,
      [seenLater, physicianId, patientId, savedThatDay, otherDay],
    ));
    const listed = await action(actor, 'list', { patientId, from: '2026-09-20', to: '2026-09-20' });
    const ids = listed.items.map((row: { id: string }) => row.id);
    assert.ok(ids.includes(seenLater));
    assert.ok(ids.includes(savedThatDay));
    assert.ok(!ids.includes(otherDay));
    assert.ok(!ids.includes(value.id));
    assert.ok(!JSON.stringify(listed.items).includes('Private'));
  });
  it('lists a work note absence without the reason or the restrictions', async () => {
    const excused = randomUUID();
    const referral = randomUUID();
    await db.withActor(actor, tx => tx.query(
      `INSERT INTO public.chart_letters(id,physician_id,patient_id,patient_name,kind,title,text,file_name,recipient,content_hash,fields)
       VALUES
       ($1,$2,$3,'Synthetic Letter','work_note','Absence fixture','Private absence wording.','n.txt','','', $4::jsonb),
       ($5,$2,$3,'Synthetic Letter','referral_letter','Referral fixture','Private referral wording.','n.txt','','', $4::jsonb)`,
      [excused, physicianId, patientId, JSON.stringify({
        seenOn: '2026-09-20', excusedFrom: '2026-09-20', excusedTo: '2026-09-22', returnOn: '2026-09-23', purpose: 'school', details: 'Private absence reason.', restrictions: 'No ladders.',
      }), referral],
    ));
    const listed = await action(actor, 'list', { patientId, q: 'Absence fixture' });
    assert.equal(listed.items.length, 1);
    assert.equal(listed.items[0].excused_from, '2026-09-20');
    assert.equal(listed.items[0].excused_to, '2026-09-22');
    assert.equal(listed.items[0].return_on, '2026-09-23');
    assert.equal(listed.items[0].purpose, 'school');
    const body = JSON.stringify(listed.items);
    assert.equal(body.includes('Private absence'), false);
    assert.equal(body.includes('No ladders'), false);
    const other = await action(actor, 'list', { patientId, q: 'Referral fixture' });
    assert.equal(other.items[0].excused_from, null);
    assert.equal(other.items[0].return_on, null);
    assert.equal(other.items[0].purpose, null);
  });
  it('includes a work note when the range meets its absence or return day', async () => {
    const excused = randomUUID();
    const outside = randomUUID();
    const split = randomUUID();
    const referral = randomUUID();
    const reversed = randomUUID();
    const fields = (patch: Record<string, string>) => JSON.stringify({
      seenOn: '2026-08-01', excusedFrom: '2026-09-20', excusedTo: '2026-09-22', returnOn: '2026-09-23',
      details: 'Private absence reason.', restrictions: 'No ladders.', ...patch,
    });
    await db.withActor(actor, tx => tx.query(
      `INSERT INTO public.chart_letters(id,physician_id,patient_id,patient_name,kind,title,text,file_name,recipient,content_hash,created_at,fields)
       VALUES
       ($1,$2,$3,'Synthetic Letter','work_note','Absence range','Private absence wording.','n.txt','','', '2026-10-02T16:00:00Z', $4::jsonb),
       ($5,$2,$3,'Synthetic Letter','work_note','Outside absence','Private outside wording.','n.txt','','', '2026-10-02T16:00:00Z', $6::jsonb),
       ($7,$2,$3,'Synthetic Letter','work_note','Split bounds','Private split wording.','n.txt','','', '2026-09-01T16:00:00Z', $8::jsonb),
       ($9,$2,$3,'Synthetic Letter','referral_letter','Referral range','Private referral wording.','n.txt','','', '2026-10-02T16:00:00Z', $4::jsonb),
       ($10,$2,$3,'Synthetic Letter','work_note','Reversed absence','Private reversed wording.','n.txt','','', '2026-10-02T16:00:00Z', $11::jsonb)`,
      [
        excused, physicianId, patientId, fields({}),
        outside, fields({ excusedFrom: '2026-08-01', excusedTo: '2026-08-02', returnOn: '2026-08-03' }),
        split, fields({ seenOn: '2026-10-15', excusedFrom: '2026-08-01', excusedTo: '2026-08-02', returnOn: '2026-08-03' }),
        referral,
        reversed, fields({ excusedFrom: '2026-09-22', excusedTo: '2026-09-20', returnOn: '2026-09-21' }),
      ],
    ));
    const ids = async (from: string, to: string) => (await action(actor, 'list', { patientId, from, to })).items.map((row: { id: string }) => row.id);
    const middle = await ids('2026-09-21', '2026-09-21');
    assert.ok(middle.includes(excused));
    assert.ok(!middle.includes(outside));
    assert.ok(!middle.includes(split));
    assert.ok(!middle.includes(referral));
    assert.ok(!middle.includes(reversed));
    const back = await ids('2026-09-23', '2026-09-23');
    assert.ok(back.includes(excused));
    assert.ok(!back.includes(outside));
    const gap = await ids('2026-08-15', '2026-08-15');
    assert.ok(!gap.includes(excused));
    assert.ok(!gap.includes(outside));
    const crossed = await ids('2026-09-20', '2026-10-02');
    assert.ok(!crossed.includes(split));
    const listed = await action(actor, 'list', { patientId, from: '2026-09-21', to: '2026-09-21' });
    const body = JSON.stringify(listed.items);
    assert.equal(body.includes('Private'), false);
    assert.equal(body.includes('No ladders'), false);
  });
  it('moves only the chart reference during a duplicate merge, preserving exact text/hash', async () => {
    await db.withActor(actor, tx => tx.query('SELECT public.reassign_patient_foreign_keys($1,$2)', [keepId, patientId]));
    const row = await action(actor, 'get', { patientId: keepId, id: value.id });
    assert.equal(row.text, value.text); assert.equal(row.patient_name, 'Synthetic Letter');
    assert.equal(row.content_hash, createHash('sha256').update(value.text).digest('hex'));
  });
  it('keeps history readable on an archived chart but refuses new letters', async () => {
    await db.withActor(actor, tx => tx.query("UPDATE public.patients SET archived_at=now(),archive_reason='Synthetic test' WHERE id=$1", [keepId]));
    assert.equal((await action(actor, 'get', { patientId: keepId, id: value.id })).text, value.text);
    await assert.rejects(action(actor, 'save', { ...value, id: randomUUID(), patientId: keepId }), { status: 409 });
  });
});
