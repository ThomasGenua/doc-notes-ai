import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * The text of a note that was never saved (migration 0142).
 *
 * It is a whole visit typed about a patient, and it is on no chart, so nobody
 * else would ever notice it being read, replaced or left behind. These hold it
 * to one clinician, to that clinician's own patients, and to going where the
 * chart goes.
 *
 * Requires a database, gated like the other database tests.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('a new note kept while it is typed', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const alice = randomUUID();
  const bob = randomUUID();
  const ada = randomUUID(); // Alice's patient
  const adaTwice = randomUUID(); // the same person registered again
  const ben = randomUUID(); // Bob's patient

  const as = (userId: string) => ({ userId, role: 'authenticated' as const, email: '' });
  const keep = (who: string, draft: { id?: string; owner?: string; patient?: string | null; notes?: string }) => {
    const id = draft.id ?? randomUUID();
    return db.withActor(as(who), async (tx) => {
      await tx.query(
        `INSERT INTO public.new_note_drafts (id, physician_id, patient_id, notes) VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO UPDATE SET physician_id = EXCLUDED.physician_id, patient_id = EXCLUDED.patient_id, notes = EXCLUDED.notes`,
        [id, draft.owner ?? who, draft.patient ?? null, draft.notes ?? 'Synthetic text.'],
      );
      return id;
    });
  };
  const read = (who: string, id: string) =>
    db.withActor(as(who), async (tx) => (await tx.query<{ notes: string; patient_id: string | null }>(
      'SELECT notes, patient_id FROM public.new_note_drafts WHERE id = $1', [id])).rows[0] ?? null);

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    db = await import('../db.js');
    await db.withoutActor(async (tx) => {
      await tx.query(
        'INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $3, now()), ($2, $4, now())',
        [alice, bob, `alice-${alice}@test.local`, `bob-${bob}@test.local`],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $4, 'Ada', 'Okoye'), ($2, $4, 'Ada', 'Okoye'), ($3, $5, 'Ben', 'Larsson')`,
        [ada, adaTwice, ben, alice, bob],
      );
    });
  });

  after(async () => {
    if (!db) return;
    await db.withoutActor(async (tx) => {
      await tx.query("SET LOCAL app.allow_destructive_purge = 'on'");
      await tx.query('DELETE FROM public.new_note_drafts WHERE physician_id = ANY($1)', [[alice, bob]]);
      await tx.query('DELETE FROM public.patient_merge_events WHERE physician_id = ANY($1)', [[alice, bob]]);
      await tx.query('DELETE FROM public.command_idempotency WHERE physician_id = ANY($1)', [[alice, bob]]);
      await tx.query('DELETE FROM public.patients WHERE physician_id = ANY($1)', [[alice, bob]]);
      await tx.query('DELETE FROM public.users WHERE id = ANY($1)', [[alice, bob]]);
    });
    await db.pool.end();
    if (db.adminPool !== db.pool) await db.adminPool.end();
  });

  it('limits service access to ordinary draft operations', async () => {
    const { rows } = await db.withoutActor((tx) => tx.query<{ privilege: string; allowed: boolean }>(
      `SELECT privilege, has_table_privilege('service_role', 'public.new_note_drafts', privilege) AS allowed
       FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS p(privilege)`,
    ));
    assert.deepEqual(rows.filter((row) => row.allowed).map((row) => row.privilege).sort(),
      ['DELETE', 'INSERT', 'SELECT', 'UPDATE']);
  });

  it('is written, replaced and thrown away by the clinician who typed it', async () => {
    const id = await keep(alice, { patient: ada, notes: 'First words.' });
    await keep(alice, { id, patient: ada, notes: 'First words, and more.' });
    assert.deepEqual(await read(alice, id), { notes: 'First words, and more.', patient_id: ada });
    await db.withActor(as(alice), (tx) => tx.query('DELETE FROM public.new_note_drafts WHERE id = $1', [id]));
    assert.equal(await read(alice, id), null);
  });

  it('cannot be read, replaced or removed by anybody else', async () => {
    const id = await keep(alice, { patient: ada });
    assert.equal(await read(bob, id), null);
    // Knowing the id is not enough to take the row over.
    await assert.rejects(keep(bob, { id, notes: 'Replaced.' }));
    await db.withActor(as(bob), (tx) => tx.query('DELETE FROM public.new_note_drafts WHERE id = $1', [id]));
    assert.equal((await read(alice, id))?.notes, 'Synthetic text.');
  });

  it('is not written in another clinician’s name, or about their patient', async () => {
    await assert.rejects(keep(alice, { owner: bob }));
    await assert.rejects(keep(alice, { patient: ben }));
  });

  it('follows its patient when two charts are merged', async () => {
    const id = await keep(alice, { patient: adaTwice });
    await db.withActor(as(alice), (tx) => tx.query('SELECT public.merge_patients($1, $2, $3)', [ada, adaTwice, randomUUID()]));
    assert.equal((await read(alice, id))?.patient_id, ada);
  });
});
