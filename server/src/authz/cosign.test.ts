import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * A co-signature is recorded by the person making it, in their own name.
 *
 * cosign_note used to record any uuid it was handed as the co-signer (only a
 * NULL id was checked against the author), and the INSERT policy checked only
 * who wrote the row. So one physician could co-sign "as" another, and an author
 * could co-sign their own note by naming themselves. Migration 0010 (main 0029) closes both;
 * rows already recorded are left alone.
 *
 * In the pilot no second physician can open a note (row-level security limits it
 * to its author), so the happy path cannot be reached through the app -- what
 * matters, and what is tested here, is that every path that WOULD record a
 * co-signature in the wrong name is refused, at the function and at the table.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.DATABASE_ADMIN_URL);

describe('note co-signatures', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const author = randomUUID();
  const other = randomUUID();
  const patientId = randomUUID();
  const noteId = randomUUID();
  const draftNoteId = randomUUID();
  const authorActor = { userId: author, email: `cosign-author-${author}@test.local` };
  const otherActor = { userId: other, email: `cosign-other-${other}@test.local` };

  const cosign = (actor: typeof authorActor, note: string, as?: string | null) =>
    db.withActor(actor, (tx) => tx.query(`SELECT public.cosign_note($1, $2) AS row`, [note, as ?? null]));
  const countRows = async () =>
    Number((await db.withoutActor((tx) => tx.query<{ n: string }>(`SELECT count(*) AS n FROM public.note_cosignatures WHERE note_id = $1`, [noteId]))).rows[0]!.n);

  before(async () => {
    db = await import('../db.js');
    await db.withoutActor(async (tx) => {
      await tx.query(`INSERT INTO public.users (id, email, email_confirmed_at) VALUES ($1, $2, now()), ($3, $4, now())`, [author, authorActor.email, other, otherActor.email]);
      await tx.query(`INSERT INTO public.patients (id, physician_id, first_name, last_name) VALUES ($1, $2, 'Co', 'Sign')`, [patientId, author]);
      await tx.query(
        `INSERT INTO public.patient_notes (id, physician_id, patient_id, patient_name, notes, status, signed_at, signed_by)
         VALUES ($1, $2, $3, 'Co Sign', 'Plan:\nRest.', 'approved', now(), $2)`,
        [noteId, author, patientId],
      );
      await tx.query(
        `INSERT INTO public.patient_notes (id, physician_id, patient_id, patient_name, notes, status)
         VALUES ($1, $2, $3, 'Co Sign', 'Plan:\nRest.', 'draft')`,
        [draftNoteId, author, patientId],
      );
    });
  });

  after(async () => {
    await db.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.note_cosignatures WHERE note_id = ANY($1::uuid[])`, [[noteId, draftNoteId]]);
      await tx.query(`DELETE FROM public.note_revisions WHERE note_id = ANY($1::uuid[])`, [[noteId, draftNoteId]]);
      await tx.query(`DELETE FROM public.patient_notes WHERE physician_id = $1`, [author]);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = $1`, [author]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1::uuid[])`, [[author, other]]);
    });
    await db.pool.end();
    if (db.adminPool !== db.pool) await db.adminPool.end();
  });

  it('refuses the author, whether or not they name themselves', async () => {
    await assert.rejects(cosign(authorActor, noteId), /author cannot co-sign/);
    // The old function let this through: the author's own id is not NULL.
    await assert.rejects(cosign(authorActor, noteId, author), /author cannot co-sign/);
    assert.equal(await countRows(), 0);
  });

  it('refuses an id that is not the caller\'s, before it looks at the note', async () => {
    await assert.rejects(cosign(otherActor, noteId, author), /only be recorded in your own name/);
    await assert.rejects(cosign(otherActor, noteId, randomUUID()), /only be recorded in your own name/);
    // Even on a note the caller cannot see, the answer is about identity, not existence.
    await assert.rejects(cosign(otherActor, randomUUID(), author), /only be recorded in your own name/);
    assert.equal(await countRows(), 0);
  });

  it('refuses a co-signature on a note the caller cannot open (the pilot: one physician per note)', async () => {
    await assert.rejects(cosign(otherActor, noteId), /note not found/);
    await assert.rejects(cosign(otherActor, noteId, other), /note not found/);
    assert.equal(await countRows(), 0);
  });

  it('refuses an unsigned note', async () => {
    await assert.rejects(cosign(authorActor, draftNoteId, null), /only signed notes can be co-signed/);
    assert.equal(
      Number((await db.withoutActor((tx) => tx.query<{ n: string }>(`SELECT count(*) AS n FROM public.note_cosignatures WHERE note_id = $1`, [draftNoteId]))).rows[0]!.n),
      0,
    );
  });

  describe('straight into the table', () => {
    const insert = (actor: typeof authorActor, note: string, signer: string, recorder: string) =>
      db.withActor(actor, (tx) =>
        tx.query(`INSERT INTO public.note_cosignatures (note_id, physician_id, attested_by) VALUES ($1, $2, $3)`, [note, signer, recorder]),
      );

    it('refuses a row in another physician\'s name', async () => {
      // The old policy checked only attested_by = auth.uid().
      await assert.rejects(insert(otherActor, noteId, author, other), /row-level security/);
      await assert.rejects(insert(authorActor, noteId, other, author), /row-level security/);
      assert.equal(await countRows(), 0);
    });

    it('refuses the author\'s own row and a row recorded by someone else', async () => {
      await assert.rejects(insert(authorActor, noteId, author, author), /row-level security/);
      await assert.rejects(insert(otherActor, noteId, other, author), /row-level security/);
      assert.equal(await countRows(), 0);
    });

    it('refuses a row on a note the writer cannot see, even in their own name', async () => {
      await assert.rejects(insert(otherActor, noteId, other, other), /row-level security/);
      assert.equal(await countRows(), 0);
    });
  });

  describe('when a second physician can open the note', () => {
    // Not reachable in the pilot, so it is made reachable for THIS note only: a
    // SELECT policy naming one random id cannot change what any other test sees.
    const policy = 'cosign_test_second_reader';
    before(async () => {
      await db.withoutActor((tx) =>
        tx.query(`CREATE POLICY ${policy} ON public.patient_notes FOR SELECT TO authenticated USING (id = '${noteId}'::uuid)`),
      );
    });
    after(async () => {
      await db.withoutActor((tx) => tx.query(`DROP POLICY IF EXISTS ${policy} ON public.patient_notes`));
    });

    it('records their own co-signature, in their own name, once', async () => {
      const first = await cosign(otherActor, noteId);
      const row = (first.rows[0] as { row: { physician_id: string; attested_by: string } }).row;
      assert.equal(row.physician_id, other);
      assert.equal(row.attested_by, other);
      // Naming themselves is the same thing, and a repeat records nothing new.
      await cosign(otherActor, noteId, other);
      const { rows } = await db.withoutActor((tx) =>
        tx.query<{ physician_id: string; attested_by: string }>(
          `SELECT physician_id, attested_by FROM public.note_cosignatures WHERE note_id = $1 AND physician_id = $2`, [noteId, other]),
      );
      assert.deepEqual(rows, [{ physician_id: other, attested_by: other }]);
      const { rows: revisions } = await db.withoutActor((tx) =>
        tx.query(`SELECT 1 FROM public.note_revisions WHERE note_id = $1 AND action = 'cosign' AND physician_id = $2`, [noteId, other]),
      );
      assert.equal(revisions.length, 1);
      await db.withoutActor((tx) => tx.query(`DELETE FROM public.note_cosignatures WHERE note_id = $1 AND physician_id = $2`, [noteId, other]));
    });

    it('still refuses to record it in the author\'s name, and the author still cannot co-sign', async () => {
      await assert.rejects(cosign(otherActor, noteId, author), /only be recorded in your own name/);
      await assert.rejects(
        db.withActor(otherActor, (tx) =>
          tx.query(`INSERT INTO public.note_cosignatures (note_id, physician_id, attested_by) VALUES ($1, $2, $3)`, [noteId, author, other])),
        /row-level security/,
      );
      await assert.rejects(cosign(authorActor, noteId), /author cannot co-sign/);
    });
  });

  it('leaves co-signatures recorded before the change readable, and leaves the table\'s history alone', async () => {
    // A row of the old, unsafe shape (recorded by `author` in `other`'s name),
    // written the way it could have been before the change.
    await db.withoutActor((tx) =>
      tx.query(`INSERT INTO public.note_cosignatures (note_id, physician_id, attested_by) VALUES ($1, $2, $3)`, [noteId, other, author]),
    );
    const seen = await db.withActor(authorActor, (tx) =>
      tx.query<{ physician_id: string; attested_by: string }>(`SELECT physician_id, attested_by FROM public.note_cosignatures WHERE note_id = $1`, [noteId]),
    );
    assert.deepEqual(seen.rows, [{ physician_id: other, attested_by: author }]);
    // And the migration itself never rewrites or removes a row.
    const sql = readFileSync(fileURLToPath(new URL('../../migrations/0010_cosign_records_the_caller.sql', import.meta.url)), 'utf8')
      .split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
    assert.doesNotMatch(sql, /\b(UPDATE|DELETE|TRUNCATE)\b[^;]*note_cosignatures/i);
  });
});
