import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';

describe('result reconciliation with row-level security', { skip: !process.env.DATABASE_ADMIN_URL }, () => {
  const user = uuid(),
    owner = { userId: user, email: user + '@example.invalid' },
    other = { userId: uuid(), email: uuid() + '@example.invalid' };
  const patientId = uuid(),
    second = uuid(),
    lab = uuid(),
    prior = uuid(),
    title = 'Test "marker" / Δ';
  let db: typeof import('../../db.js'),
    run: typeof import('./continuity.js').continuity,
    results: typeof import('./results.js').resultAction;
  const seed = async (
    pid: string,
    id: string,
    at: number,
    value: string | null,
    unit: string | null,
    flag = false,
  ) => {
    await db.withActor(owner, (tx) =>
      tx.query(
        `INSERT INTO public.lab_results(id,physician_id,patient_id,patient_name,test_name,test_date,value,unit,is_abnormal,reference_range,physician_notes)
    VALUES($1,$2,$3,'Synthetic',$4,public.clinic_today()+$5::int,$6,$7,$8,'0-10',$9)`,
        [id, user, pid, title, at, value, unit, flag, 'Private note\nwith \\ and "'],
      ),
    );
  };
  before(async () => {
    db = await import('../../db.js');
    run = (await import('./continuity.js')).continuity;
    results = (await import('./results.js')).resultAction;
    await db.withoutActor(async (tx) => {
      for (const a of [owner, other])
        await tx.query('INSERT INTO public.users(id,email) VALUES($1,$2)', [a.userId, a.email]);
      await tx.query(
        "INSERT INTO public.patients(id,physician_id,first_name,last_name) VALUES($1,$2,'First','Patient'),($3,$2,'Second','Patient')",
        [patientId, user, second],
      );
    });
    await seed(patientId, lab, -1, '9007199254740993.25', 'mg', true);
    await seed(patientId, prior, -4, '9007199254740993.15', 'mg');
    await seed(patientId, uuid(), -2, '100', 'g');
    await seed(second, uuid(), -2, '25', 'mg');
  });
  after(async () => {
    if (!db) return;
    try {
      await db.withoutActor(async (tx) => {
        await tx.query("SET LOCAL app.allow_destructive_purge='on'");
        await tx.query('DELETE FROM public.patients WHERE physician_id=$1', [user]);
        await tx.query('DELETE FROM public.users WHERE id=ANY($1::uuid[])', [[user, other.userId]]);
      });
    } finally {
      await db.pool.end();
      if (db.adminPool !== db.pool) await db.adminPool.end();
    }
  });
  type Item = { id: string; patientId: string; stage: string; stamp: string; flagged: boolean };
  type Page = { items: Item[]; counts: Record<string, number>; today: string };
  const list = (q = {}, actor = owner) => run(actor, 'result-checks', q) as Promise<Page>;
  const compare = (b: Item, actor = owner) =>
    run(actor, 'result-comparison', { patientId: b.patientId, sourceId: b.id, stamp: b.stamp }) as Promise<{
      delta: string | null;
      previousValue: string | null;
      ambiguous: boolean;
    }>;
  const source = (id: string = lab) =>
    results(owner, 'source', { patientId, sourceId: id, kind: 'lab', fromReview: true }) as Promise<{
      hash: string;
    }>;
  it('filters active charts, compares exact units with decimal arithmetic and does not leak the text into summaries', async () => {
    const page = await list({ patientId });
    assert.deepEqual(page.counts, { untracked: 3 });
    assert.equal(page.items[0]!.id, lab);
    assert.ok(!JSON.stringify(page).includes('Private note'));
    assert.equal(page.items[0]!.stamp, (await source()).hash);
    assert.equal((await list({ flagged: true })).items.length, 1);
    assert.equal((await list({ overdue: true })).items.length, 0);
    assert.deepEqual((await list({}, other)).items, []);
    const prev = await compare(page.items[0]!);
    assert.equal(prev.previousValue, '9007199254740993.15');
    assert.equal(prev.delta, '0.10');
    await assert.rejects(compare(page.items[0]!, other), { status: 409 });
    await assert.rejects(compare({ ...page.items[0]!, patientId: second }), { status: 409 });
    await assert.rejects(list({ actorId: other.userId }), { status: 400 });
    assert.equal(
      (await db.adminPool.query('SELECT FROM public.result_followthrough WHERE physician_id=$1', [user]))
        .rowCount,
      0,
    );
  });
  it('withholds differences for ambiguous days and missing units or values', async () => {
    await seed(patientId, uuid(), -4, '11', 'mg');
    const noUnit = uuid(),
      missing = uuid();
    await seed(patientId, noUnit, 0, '4', null);
    await seed(patientId, missing, 0, null, 'mg');
    const page = await list({ patientId });
    for (const item of page.items) assert.equal(item.stamp, (await source(item.id)).hash);
    const duplicate = await compare(page.items.find((i) => i.id === lab)!);
    assert.equal(duplicate.ambiguous, true);
    assert.equal(duplicate.previousValue, null);
    for (const id of [lab, noUnit, missing])
      assert.equal((await compare(page.items.find((i) => i.id === id)!)).delta, null);
  });
  it('keeps communication visible without a deadline and resurfaces a changed completed result until explicit restart', async () => {
    const original = (await list({ flagged: true })).items[0]!;
    const record = { patientId, id: uuid(), fromReview: true, sourceHash: original.stamp, confirmed: true };
    await results(owner, 'start', { ...record, kind: 'lab', sourceId: lab, version: 0, mutationId: uuid() });
    const change = (version: number, state: string, more = {}) =>
      results(owner, 'advance', { ...record, version, state, mutationId: uuid(), ...more });
    assert.equal((await list({ flagged: true })).items[0]!.stage, 'received');
    await change(1, 'reviewed');
    assert.equal((await list({ stage: 'reviewed' })).items[0]!.id, lab);
    const communication = 'Synthetic discussion';
    await change(2, 'communicated', { communication });
    await change(3, 'follow_up', { communication, plan: 'Check', dueDate: '2020-01-01' });
    assert.equal((await list({ overdue: true })).items[0]!.stage, 'follow_up');
    await change(4, 'completed', { communication, plan: 'Done' });
    assert.equal((await list({ flagged: true })).items.length, 0);
    const alerts = () => run(owner, 'safety-inbox', { kind: 'abnormal' }) as Promise<Page>;
    assert.equal((await alerts()).items.length, 0);
    await db.withActor(owner, (tx) =>
      tx.query("UPDATE public.lab_results SET value='5.27',test_name='Corrected' WHERE id=$1", [lab]),
    );
    const fresh = (await list({ stage: 'changed' })).items[0]!;
    assert.equal(fresh.stamp, (await source()).hash);
    assert.equal((await alerts()).items[0]!.id, lab);
    await assert.rejects(compare(original), { status: 409 });
    await assert.rejects(results(owner, 'reopen', { ...record, version: 5, mutationId: uuid() }), {
      status: 409,
    });
    const reopened = (await results(owner, 'reopen', {
      ...record,
      sourceHash: fresh.stamp,
      version: 5,
      mutationId: uuid(),
    })) as { item: { title: string; communication: string } };
    assert.equal(reopened.item.title, 'Corrected');
    assert.equal(reopened.item.communication, '');
    assert.equal((await list({ flagged: true })).items[0]!.stage, 'received');
    assert.equal((await list({ stage: 'changed' })).items.length, 0);
  });
  it('paginates without repeating rows and rechecks a directive before disclosing the comparison', async () => {
    for (let n = 0; n < 26; n++) await seed(second, uuid(), -n, String(n), 'mg');
    const first = await list({ patientId: second }),
      next = await list({ patientId: second, offset: 25 });
    assert.equal(first.items.length, 25);
    assert.equal(next.items.length, 2);
    assert.equal(new Set([...first.items, ...next.items].map((r) => r.id)).size, 27);
    await db.withActor(owner, (tx) =>
      tx.query(
        "INSERT INTO public.consent_directives(physician_id,patient_id,directive,scope,effective_on) VALUES($1,$2,'withhold_records','Test',public.clinic_today())",
        [user, second],
      ),
    );
    assert.equal((await list({ patientId: second })).items.length, 0);
    await assert.rejects(compare(first.items[0]!), { status: 409 });
    await db.adminPool.query('UPDATE public.patients SET archived_at=now() WHERE id=$1', [patientId]);
    assert.equal((await list()).items.length, 0);
  });
});
