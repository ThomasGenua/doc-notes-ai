import { before, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);
describe('scribe setup transaction under RLS', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  let api: Server;
  let base = '';
  let token = '';
  let otherToken = '';
  const actorId = randomUUID();
  const otherId = randomUUID();
  const legacyId = randomUUID();
  const body = { p_full_name: 'Test Clinician', p_country: 'CA', p_practice_name: 'Rehearsal Test Clinic',
    p_clinic_time_zone: 'America/Toronto', p_note_length: 'brief', p_note_format: 'bullets', p_note_organization: 'soap' };
  const post = (value: unknown, auth = token) => fetch(`${base}/rpc/complete_scribe_setup`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${auth}` }, body: JSON.stringify(value),
  });
  before(async () => {
    // No free notes on offer here: the account below has no plan of any kind,
    // which is the state setup has to work in before one is chosen. With the
    // trial on, a new account opens the chart (billing/subscription-routes.test.ts).
    process.env.TRIAL_NOTE_LIMIT = '0';
    db = await import('../db.js');
    const { buildApp } = await import('../app.js');
    const { issueAccessToken } = await import('../auth/tokens.js');
    for (const id of [actorId, otherId]) await db.withoutActor(tx => tx.query(
      'INSERT INTO public.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [id, `${id}@test.local`]));
    token = await issueAccessToken({ userId: actorId, email: `${actorId}@test.local` });
    otherToken = await issueAccessToken({ userId: otherId, email: `${otherId}@test.local` });
    api = createServer(buildApp());
    await new Promise<void>(resolve => api.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
  });
  after(async () => {
    await db.withoutActor(async tx => {
      await tx.query('DELETE FROM public.practices WHERE created_by = ANY($1::uuid[])', [[actorId, otherId]]);
      await tx.query('DELETE FROM public.users WHERE id = ANY($1::uuid[])', [[actorId, otherId]]);
    });
    await new Promise<void>(resolve => api.close(() => resolve()));
    await db.pool.end();
    if (db.adminPool !== db.pool) await db.adminPool.end();
  });
  it('runs with a non-bypass API role', async () => {
    const { rows } = await db.pool.query('SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user');
    assert.equal(rows[0].rolbypassrls, false); assert.equal(rows[0].rolsuper, false);
  });
  it('rejects bad settings and rolls back its progress insert', async () => {
    const res = await post({ ...body, p_note_format: 'invented' });
    assert.equal(res.status, 400, await res.text());
    const { rows } = await db.withoutActor(tx => tx.query('SELECT * FROM public.onboarding_progress WHERE user_id=$1', [actorId]));
    assert.equal(rows.length, 0);
  });
  it('preserves legacy progress and sample references on skip', async () => {
    await db.withoutActor(tx => tx.query("INSERT INTO public.onboarding_progress(user_id,completed,seeded_patient_id) VALUES($1,'{\"profile\":true}',$2)", [actorId, legacyId]));
    const res = await post({ p_skip: true });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { profile: true, scribe_v1: { version: 1, status: 'skipped' } });
  });
  it('rolls back practice, membership and progress if the profile write fails', async () => {
    // Fault injection is confined to this test actor in the disposable database.
    const name = `fail_setup_${otherId.replaceAll('-', '')}`;
    await db.withoutActor(tx => tx.query(`
      CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.user_id = '${otherId}'::uuid THEN RAISE EXCEPTION 'injected profile failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER ${name} BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.${name}();`));
    try {
      assert.equal((await post(body, otherToken)).status, 500);
      const { rows } = await db.withoutActor(tx => tx.query(`SELECT
        (SELECT count(*) FROM public.practices WHERE created_by=$1)::int AS practices,
        (SELECT count(*) FROM public.practice_members WHERE user_id=$1)::int AS memberships,
        (SELECT count(*) FROM public.onboarding_progress WHERE user_id=$1)::int AS progress`, [otherId]));
      assert.deepEqual(rows[0], { practices: 0, memberships: 0, progress: 0 });
    } finally {
      await db.withoutActor(tx => tx.query(`DROP TRIGGER ${name} ON public.profiles; DROP FUNCTION public.${name}();`));
    }
  });
  it('saves once across concurrent requests and a retry after a lost response', async () => {
    const responses = await Promise.all([post(body), post(body)]);
    for (const response of responses) assert.equal(response.status, 200, await response.clone().text());
    const saved = await responses[0].json();
    assert.deepEqual(await responses[1].json(), saved);
    assert.deepEqual(await (await post(body)).json(), saved);
    const snapshot = await db.withoutActor(async tx => ({
      practices: (await tx.query('SELECT id FROM public.practices WHERE created_by=$1', [actorId])).rows,
      memberships: (await tx.query('SELECT role FROM public.practice_members WHERE user_id=$1', [actorId])).rows,
      profiles: (await tx.query('SELECT full_name,note_style_length FROM public.profiles WHERE user_id=$1', [actorId])).rows,
      progress: (await tx.query('SELECT seeded_patient_id,completed FROM public.onboarding_progress WHERE user_id=$1', [actorId])).rows,
    }));
    assert.equal(snapshot.practices.length, 1); assert.equal(snapshot.memberships[0].role, 'owner');
    assert.equal(snapshot.profiles[0].note_style_length, 'brief');
    assert.equal(snapshot.progress[0].seeded_patient_id, legacyId);
    assert.equal(snapshot.progress[0].completed.profile, true);
    assert.equal(snapshot.progress[0].completed.scribe_v1.status, 'completed');
    // Successful account setup must not seed any clinical artefact.
    for (const table of ['patients', 'patient_notes', 'appointments', 'tasks']) {
      const { rows } = await db.withoutActor(tx => tx.query(`SELECT count(*)::int AS n FROM public.${table} WHERE physician_id=$1`, [actorId]));
      assert.equal(rows[0].n, 0, table);
    }
  });
  it('does not overwrite completed setup when skipping or replaying', async () => {
    const original = await (await post(body)).json();
    assert.deepEqual(await (await post({ p_skip: true })).json(), original);
    assert.deepEqual(await (await post({ ...body, p_practice_name: 'Duplicate' })).json(), original);
  });
  it('reads its own settings for setup without a plan, and nothing clinical', async () => {
    // Neither test clinician has a subscription: this is a new account
    // filling in the setup screen before choosing a plan.
    const get = (path: string) => fetch(`${base}/data/${path}`, { headers: { authorization: `Bearer ${token}` } });
    const profile = await get(`profiles?select=full_name,country&user_id=eq.${actorId}`);
    assert.equal(profile.status, 200, await profile.clone().text());
    assert.equal((await profile.json() as Array<{ full_name: string }>)[0]?.full_name, 'Test Clinician');
    const memberships = await get(`practice_members?select=id&user_id=eq.${actorId}&is_active=eq.true`);
    assert.equal(memberships.status, 200, await memberships.clone().text());
    // Only the clinician's own rows, as with a plan.
    await db.withoutActor(tx => tx.query("INSERT INTO public.profiles(user_id,full_name) VALUES($1,'Other Clinician')", [otherId]));
    try {
      const others = await get(`profiles?select=user_id&user_id=eq.${otherId}`);
      assert.equal(others.status, 200);
      assert.deepEqual(await others.json(), []);
    } finally {
      await db.withoutActor(tx => tx.query('DELETE FROM public.profiles WHERE user_id=$1', [otherId]));
    }
    // Reading the chart, or writing the profile outside setup, still needs one.
    assert.equal((await get('patients?select=id')).status, 402);
    const write = await fetch(`${base}/data/profiles?user_id=eq.${actorId}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ specialty: 'Changed outside setup' }),
    });
    assert.equal(write.status, 402);
  });
  it('cannot read another clinician progress or choose the actor', async () => {
    const response = await fetch(`${base}/data/onboarding_progress?user_id=eq.${actorId}`, { headers: { authorization: `Bearer ${otherToken}` } });
    assert.equal(response.status, 200); assert.deepEqual(await response.json(), []);
    // Unknown args are ignored by the RPC allowlist; they cannot select an actor.
    const skipped = await post({ p_skip: true, p_user_id: actorId }, otherToken);
    assert.equal(skipped.status, 200);
    const { rows } = await db.withoutActor(tx => tx.query('SELECT user_id,completed FROM public.onboarding_progress WHERE user_id=$1', [otherId]));
    assert.equal(rows[0].completed.scribe_v1.status, 'skipped');
    assert.equal((await post(body, '')).status, 401);
  });
});
