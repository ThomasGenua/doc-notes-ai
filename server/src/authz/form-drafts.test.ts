import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * Form drafts, checked in the row.
 *
 * A form goes to an insurer, an employer or a government body and is acted on
 * by someone who cannot see how it was produced. The rules that keep it
 * honest — it answers one patient, it answers the shape it was started from,
 * and a second tab cannot overwrite a first one field by field — are enforced
 * here rather than in the screen, because the screen is not the only way in.
 *
 * Cross-clinician access is covered by RLS and exercised through the ordinary
 * application role, not a privileged one.
 *
 * Requires a database, gated like the other database tests.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('form drafts', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  const alice = randomUUID();
  const bob = randomUUID();
  const ada = randomUUID();
  const ben = randomUUID();

  const SNAPSHOT = JSON.stringify([
    { id: 'diagnosis', label: 'Diagnosis', type: 'text', required: true, answerKind: 'factual' },
  ]);

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    db = await import('../db.js');
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $3, now()), ($2, $4, now())`,
        [alice, bob, `alice-${alice}@test.local`, `bob-${bob}@test.local`],
      );
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $3, 'Ada', 'Okoye'), ($2, $4, 'Ben', 'Larsson')`,
        [ada, ben, alice, bob],
      );
    });
  });

  after(async () => {
    if (!db) return;
    await db.withoutActor(async (tx) => {
      await tx.query(`SET LOCAL app.allow_destructive_purge = 'on'`);
      await tx.query(`DELETE FROM public.patients WHERE physician_id = ANY($1)`, [[alice, bob]]);
      await tx.query(`DELETE FROM public.users WHERE id = ANY($1)`, [[alice, bob]]);
    });
    await db.pool.end();
  });

  const actor = (userId: string) => ({ userId, role: 'authenticated' as const, email: '' });

  const createDraft = (physician: string, patient: string) =>
    db.withActor(actor(physician), async (tx) => {
      const { rows } = await tx.query<{ id: string; version: number }>(
        `INSERT INTO public.form_drafts
           (patient_id, physician_id, template_name, template_version, template_snapshot)
         VALUES ($1, $2, 'Fictional Capacity Form', 1, $3::jsonb)
         RETURNING id, version`,
        [patient, physician, SNAPSHOT],
      );
      return rows[0]!;
    });

  it('a clinician can start a draft on their own patient', async () => {
    const draft = await createDraft(alice, ada);
    assert.ok(draft.id);
    assert.equal(draft.version, 1);
  });

  it('refuses a draft on another clinician’s patient', async () => {
    // The row-level policy requires the patient to be the caller's.
    await assert.rejects(() => createDraft(alice, ben), /row-level security/i);
  });

  it('does not show one clinician another clinician’s draft', async () => {
    const draft = await createDraft(alice, ada);
    const visible = await db.withActor(actor(bob), async (tx) => {
      const { rows } = await tx.query(`SELECT id FROM public.form_drafts WHERE id = $1`, [draft.id]);
      return rows.length;
    });
    assert.equal(visible, 0);
  });

  it('bumps the version on every write, so a stale one is detectable', async () => {
    const draft = await createDraft(alice, ada);
    const after = await db.withActor(actor(alice), async (tx) => {
      const { rows } = await tx.query<{ version: number }>(
        `UPDATE public.form_drafts SET answers = '{"diagnosis":{"state":"accepted"}}'::jsonb
          WHERE id = $1 RETURNING version`,
        [draft.id],
      );
      return rows[0]!.version;
    });
    assert.equal(after, 2);
  });

  it('refuses a write carrying a stale version', async () => {
    // Two tabs answering the same form would otherwise overwrite each other one
    // field at a time, with nothing on either screen saying so.
    const draft = await createDraft(alice, ada);
    await db.withActor(actor(alice), async (tx) => {
      await tx.query(`UPDATE public.form_drafts SET answers = '{}'::jsonb WHERE id = $1`, [draft.id]);
    });
    await assert.rejects(
      () =>
        db.withActor(actor(alice), async (tx) => {
          await tx.query(
            `UPDATE public.form_drafts SET answers = '{"x":1}'::jsonb, version = $2 WHERE id = $1`,
            [draft.id, 1],
          );
        }),
      /form draft version conflict/,
    );
  });

  it('refuses to move a draft to another patient', async () => {
    // It would carry its answers and its evidence to a different person.
    const draft = await createDraft(alice, ada);
    await assert.rejects(
      () =>
        db.withActor(actor(alice), async (tx) => {
          await tx.query(`UPDATE public.form_drafts SET patient_id = $2 WHERE id = $1`, [draft.id, ben]);
        }),
      /cannot be moved to another patient/,
    );
  });

  it('refuses to change the template a draft was started from', async () => {
    // The approval was of a specific document with specific questions.
    const draft = await createDraft(alice, ada);
    await assert.rejects(
      () =>
        db.withActor(actor(alice), async (tx) => {
          await tx.query(`UPDATE public.form_drafts SET template_version = 2 WHERE id = $1`, [draft.id]);
        }),
      /answers the template it was started from/,
    );
  });

  it('refuses an approved status with no approval stamp', async () => {
    const draft = await createDraft(alice, ada);
    await assert.rejects(
      () =>
        db.withActor(actor(alice), async (tx) => {
          await tx.query(`UPDATE public.form_drafts SET status = 'approved' WHERE id = $1`, [draft.id]);
        }),
      /form_drafts_approved_has_stamp/,
    );
  });

  describe('export records', () => {
    it('records an artifact against the draft version it came from', async () => {
      const draft = await createDraft(alice, ada);
      const recorded = await db.withActor(actor(alice), async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO public.form_draft_exports
             (draft_id, physician_id, draft_version, format, answers_snapshot)
           VALUES ($1, $2, $3, 'pdf', '{"diagnosis":{"value":"T2DM"}}'::jsonb) RETURNING id`,
          [draft.id, alice, draft.version],
        );
        return rows[0]!.id;
      });
      assert.ok(recorded);
    });

    it('cannot be rewritten afterwards', async () => {
      // The record is evidence of what was produced. If it can be edited it
      // stops being evidence of anything.
      //
      // Asserted on the outcome rather than on an exception, because more than
      // one layer refuses and they refuse differently. There is no UPDATE
      // policy, so RLS matches no row and the statement reports success having
      // changed nothing; the trigger is the second line, for a role that would
      // pass RLS. What matters either way is that the row did not move.
      const draft = await createDraft(alice, ada);
      const id = await db.withActor(actor(alice), async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO public.form_draft_exports
             (draft_id, physician_id, draft_version, format, answers_snapshot)
           VALUES ($1, $2, 1, 'pdf', '{}'::jsonb) RETURNING id`,
          [draft.id, alice],
        );
        return rows[0]!.id;
      });

      await db
        .withActor(actor(alice), async (tx) => {
          await tx.query(`UPDATE public.form_draft_exports SET format = 'text' WHERE id = $1`, [id]);
        })
        .catch(() => undefined);

      const format = await db.withActor(actor(alice), async (tx) => {
        const { rows } = await tx.query<{ format: string }>(
          `SELECT format FROM public.form_draft_exports WHERE id = $1`,
          [id],
        );
        return rows[0]?.format;
      });
      assert.equal(format, 'pdf');
    });

    it('refuses an export against another clinician’s draft', async () => {
      const draft = await createDraft(alice, ada);
      await assert.rejects(
        () =>
          db.withActor(actor(bob), async (tx) => {
            await tx.query(
              `INSERT INTO public.form_draft_exports
                 (draft_id, physician_id, draft_version, format, answers_snapshot)
               VALUES ($1, $2, 1, 'pdf', '{}'::jsonb)`,
              [draft.id, bob],
            );
          }),
        /row-level security/i,
      );
    });
  });
});
