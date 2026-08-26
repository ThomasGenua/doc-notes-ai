import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * The audit hash chain, against the traffic that used to break it.
 *
 * Issue #15 reported broken links and blamed a concurrency race. It was not a
 * race. `created_at` defaults to now(), which is TRANSACTION START time, so
 * every audit row a single transaction writes carries an identical timestamp;
 * the chain's tie-break was `id`, a random uuid. The tail lookup therefore
 * picked whichever tied row had the largest uuid rather than the one actually
 * written last, chained onto it, and orphaned the row in between.
 *
 * No concurrency is needed to trigger that — one transaction that touches two
 * PHI tables is enough, and a clinician creating a patient and their first
 * problem does it on day one. The tests here are the smallest traffic that
 * reproduced the damage, which is why they look mundane.
 *
 * Requires a database, gated like the rest.
 */

const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

interface ChainRow {
  physician_id: string;
  row_count: string;
  broken_links: string;
  forked_rows: string;
}

describe('audit_logs hash chain', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');
  let physician = '';
  let patient = '';

  before(async () => {
    db = await import('../db.js');
    physician = randomUUID();
    patient = randomUUID();
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.users (id, email, email_confirmed_at)
         VALUES ($1, $2, now()) ON CONFLICT (id) DO NOTHING`,
        [physician, `chain-${physician}@test.local`],
      );
    });
  });

  after(async () => {
    await db?.withoutActor(async (tx) => {
      await tx.query(`SELECT set_config('app.allow_destructive_purge', 'on', true)`);
      await tx.query(`DELETE FROM public.patients WHERE id = $1`, [patient]);
      await tx.query(`DELETE FROM public.users WHERE id = $1`, [physician]);
    });
    await db?.pool.end();
  });

  /** verify_audit_chain() restricted to this test's stream. */
  const chain = () =>
    db.withoutActor(async (tx) => {
      const { rows } = await tx.query<ChainRow>(
        `SELECT * FROM public.verify_audit_chain() WHERE physician_id = $1`,
        [physician],
      );
      return rows[0];
    });

  it('stays intact when one transaction writes several audit rows', async () => {
    // The original failure: a patient and their problems in one transaction, so
    // every audit row shares a created_at to the microsecond and the old
    // ordering had nothing left to sort them by but a random uuid.
    //
    // Eight rows rather than the three that first showed the bug. The broken
    // tail lookup returns the LARGEST uuid among tied rows, so it lands on the
    // right predecessor whenever the uuids happen to come out in ascending
    // order — probability 1/n!. At n=3 that is one run in six, which is a test
    // that passes against the defect often enough to be dismissed as flaky. At
    // n=8 it is one in 40,320.
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.patients (id, physician_id, first_name, last_name)
         VALUES ($1, $2, 'Chain', 'Probe')`,
        [patient, physician],
      );
      const problems = [
        'Type 2 diabetes', 'Hypertension', 'Asthma', 'Osteoarthritis',
        'Hypothyroidism', 'Atrial fibrillation', 'Chronic kidney disease',
      ];
      for (const problem of problems) {
        await tx.query(
          `INSERT INTO public.patient_problems (patient_id, physician_id, patient_name, problem_name)
           VALUES ($1, $2, 'Chain Probe', $3)`,
          [patient, physician, problem],
        );
      }
    });

    const result = await chain();
    assert.equal(Number(result?.broken_links), 0, 'one transaction must not break the chain');
    assert.equal(Number(result?.forked_rows), 0, 'no row may claim a predecessor another row already claims');
  });

  it('gives those rows identical timestamps, which is why seq exists', async () => {
    // Asserted rather than assumed. If a future change makes created_at
    // per-statement, the ordering defect becomes much harder to hit and this
    // suite would quietly stop testing anything without saying so.
    const distinct = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `SELECT count(DISTINCT created_at)::text AS n FROM public.audit_logs
          WHERE physician_id = $1 AND table_name IN ('patients', 'patient_problems')`,
        [physician],
      );
      return Number(rows[0]!.n);
    });

    assert.equal(distinct, 1, 'expected one transaction to produce one timestamp');
  });

  it('stays intact when one statement deletes several rows', async () => {
    // AFTER DELETE triggers firing inside one statement, all writing audit rows
    // with the same timestamp. This is the shape that produced a genuine fork
    // rather than only a mis-ordering: two rows chained onto the same
    // predecessor because the tail lookup kept returning the largest uuid.
    //
    // Deleting the seven problems left by the test above plus one more, for the
    // same 1/n! reason.
    await db.withoutActor(async (tx) => {
      await tx.query(
        `INSERT INTO public.patient_problems (patient_id, physician_id, patient_name, problem_name)
         VALUES ($1, $2, 'Chain Probe', 'Eczema')`,
        [patient, physician],
      );
      await tx.query(`DELETE FROM public.patient_problems WHERE patient_id = $1`, [patient]);
    });

    const result = await chain();
    assert.equal(Number(result?.broken_links), 0, 'a multi-row delete must not break the chain');
    assert.equal(Number(result?.forked_rows), 0, 'a multi-row delete must not fork the chain');
  });

  it('assigns seq in append order, strictly increasing per stream', async () => {
    const outOfOrder = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `WITH s AS (
           SELECT seq, lag(seq) OVER (ORDER BY seq) AS prev,
                  row_hash, lag(row_hash) OVER (ORDER BY seq) AS prev_row_hash, prev_hash
             FROM public.audit_logs WHERE physician_id = $1
         )
         SELECT count(*)::text AS n FROM s
          WHERE prev IS NOT NULL AND (seq <= prev OR prev_hash IS DISTINCT FROM prev_row_hash)`,
        [physician],
      );
      return Number(rows[0]!.n);
    });

    assert.equal(outOfOrder, 0, 'seq order must be the chain order');
  });

  it('would report breaks on this same sound data under the old ordering', async () => {
    // The control. Without it, "0 broken links" could just mean the verifier
    // got weaker — this shows the chain being written here is one the previous
    // scheme would have called broken, so the fix is in the ordering and not in
    // a check that stopped looking.
    const oldOrdering = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ n: string }>(
        `WITH o AS (
           SELECT prev_hash, lag(row_hash) OVER (ORDER BY created_at, id) AS expected
             FROM public.audit_logs WHERE physician_id = $1
         )
         SELECT count(*)::text AS n FROM o
          WHERE expected IS NOT NULL AND prev_hash IS DISTINCT FROM expected`,
        [physician],
      );
      return Number(rows[0]!.n);
    });

    assert.ok(
      oldOrdering > 0,
      'expected the (created_at, id) ordering to still report breaks on this data — ' +
        'if it does not, this suite is no longer exercising the defect',
    );
  });

  it('records every rebaseline, so a rewritten chain is never silent', async () => {
    const recorded = await db.withoutActor(async (tx) => {
      const { rows } = await tx.query<{ migration: string; reason: string }>(
        `SELECT migration, reason FROM public.audit_chain_rebaselines ORDER BY applied_at`,
      );
      return rows;
    });

    assert.ok(recorded.length > 0, 'the migration that recomputed hashes must leave a record');
    assert.ok(
      recorded.some((r) => r.migration.includes('audit-chain-append-order')),
      'the append-order rebaseline must be on the record',
    );
    for (const r of recorded) {
      assert.ok(r.reason.length > 40, `${r.migration} does not say why it rewrote the chain`);
    }
  });

  it('refuses to let a signed-in user write its own provenance', async () => {
    // audit_chain_rebaselines is select-only in the authorization registry. A
    // row arriving over the API would be someone manufacturing an explanation
    // for a chain they rewrote themselves.
    //
    // Asserted through scopeFor rather than by reading the registry object, so
    // what is being checked is the decision the request path actually makes.
    const { scopeFor, isTableExposed } = await import('./policies.js');
    const { ParamBuilder } = await import('./scopes.js');
    const actor = { userId: physician, email: 'chain@test.local' };
    const scope = (action: 'select' | 'insert' | 'update' | 'delete', table = 'audit_chain_rebaselines') =>
      scopeFor(table, action, 't', actor, new ParamBuilder());

    assert.ok(isTableExposed('audit_chain_rebaselines'), 'the table must be readable');
    assert.notEqual(scope('select'), 'false', 'a signed-in user must be able to read it');

    // Compared against a table the registry has never heard of: the write
    // actions must be refused exactly as hard as that.
    for (const action of ['insert', 'update', 'delete'] as const) {
      assert.equal(
        scope(action),
        scope(action, 'no_such_table_at_all'),
        `${action} on audit_chain_rebaselines must be denied like an unregistered table`,
      );
    }
  });
});
