import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

/**
 * Account deletion has to be told about every table that holds a physician's
 * rows. It used to be a hand-kept list, and it drifted: tasks and their history
 * were never in it, so a deleted account left them behind while the route said
 * everything was gone.
 *
 * This walks the migrated schema. Every table with a physician_id or user_id
 * must be one of: emptied by an explicit step, removed by cascade from
 * something that is, or named in RETAINED_AFTER_DELETION. A new table that is
 * none of those fails here, which makes "do we delete this on account closure?"
 * a question somebody has to answer instead of one nobody asked.
 */
const HAS_DB = Boolean(process.env.DATABASE_URL && process.env.JWT_SIGNING_KEY);

describe('account deletion covers every table that holds a physician’s rows', { skip: !HAS_DB }, () => {
  let db: typeof import('../db.js');

  before(async () => {
    process.env.CORS_ORIGINS ??= 'http://localhost:5173';
    db = await import('../db.js');
  });

  after(async () => {
    await db?.pool.end();
    if (db && db.adminPool !== db.pool) await db.adminPool.end();
  });

  it('accounts for every table, and lists nothing that does not exist', async () => {
    const { ACCOUNT_DELETION_TABLES, RETAINED_AFTER_DELETION } = await import('./delete.js');

    const { rows: holders } = await db.withoutActor((tx) =>
      tx.query<{ t: string }>(
        `SELECT DISTINCT c.table_name AS t
           FROM information_schema.columns c
           JOIN information_schema.tables t
             ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
          WHERE c.table_schema = 'public' AND c.column_name IN ('physician_id', 'user_id')`,
      ),
    );

    // Everything reached by ON DELETE CASCADE from an emptied table, the
    // patients, or the user row itself.
    const { rows: reached } = await db.withoutActor((tx) =>
      tx.query<{ t: string }>(
        `WITH RECURSIVE reached(oid) AS (
           SELECT to_regclass(format('public.%I',name))::oid FROM unnest($1::text[]) AS root(name)
           UNION
           SELECT con.conrelid
             FROM pg_constraint con JOIN reached r ON con.confrelid = r.oid
            WHERE con.contype = 'f' AND con.confdeltype = 'c' AND con.conrelid <> con.confrelid
         )
         SELECT n.nspname || '.' || c.relname AS t FROM reached r JOIN pg_class c ON c.oid=r.oid JOIN pg_namespace n ON n.oid=c.relnamespace`,
        [[...ACCOUNT_DELETION_TABLES,'users','patients']],
      ),
    );
    const covered = new Set([...reached.map((r) => r.t.replace(/^public\./, '')), ...RETAINED_AFTER_DELETION]);
    for(const t of ['private.guidance_topic_requests','private.protocol_source_links','private.protocol_review_tasks'])
      assert.ok(covered.has(t),t+' must be reached by account erasure');
    for (const t of ['private.visit_document_drafts', 'private.research_threads', 'private.research_collections'])
      assert.ok(covered.has(t), t + ' must be reached by account erasure');

    const unaccounted = holders.map((h) => h.t).filter((t) => !covered.has(t)).sort();
    assert.deepEqual(
      unaccounted,
      [],
      `these tables hold a physician's rows and account deletion neither clears nor retains them: ${unaccounted.join(', ')}`,
    );

    const { rows: all } = await db.withoutActor((tx) =>
      tx.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public'`),
    );
    const known = new Set(all.map((r) => r.t));
    const stale = [...ACCOUNT_DELETION_TABLES, ...RETAINED_AFTER_DELETION].filter((t) => !known.has(t));
    assert.deepEqual(stale, [], `listed but not in the schema: ${stale.join(', ')}`);
  });

  it('does not list a table as both deleted and retained', async () => {
    const { ACCOUNT_DELETION_TABLES, RETAINED_AFTER_DELETION } = await import('./delete.js');
    const both = RETAINED_AFTER_DELETION.filter((t) => ACCOUNT_DELETION_TABLES.includes(t));
    assert.deepEqual(both, []);
  });

  /**
   * The clinical tables above are reached by cascade, not by a step of their own.
   * That is intentional — and fragile: dropping the cascade would leave unsigned
   * visit drafts and research threads behind while the first walk still passed
   * for any table reached some other way. Assert the mechanism itself.
   */
  it('reaches clinical drafts, research threads and reading lists through an ON DELETE CASCADE foreign key', async () => {
    const { rows } = await db.withoutActor((tx) =>
      tx.query<{ t: string; column: string; referenced_column: string; on_delete: string }>(
        `SELECT rel.relname AS t,
                (SELECT a.attname FROM pg_attribute a WHERE a.attrelid = con.conrelid AND a.attnum = con.conkey[1]) AS column,
                (SELECT a.attname FROM pg_attribute a WHERE a.attrelid = con.confrelid AND a.attnum = con.confkey[1]) AS referenced_column,
                con.confdeltype AS on_delete
           FROM pg_constraint con
           JOIN pg_class rel ON rel.oid = con.conrelid
           JOIN pg_namespace n ON n.oid = rel.relnamespace
           JOIN pg_class frel ON frel.oid = con.confrelid
           JOIN pg_namespace fn ON fn.oid = frel.relnamespace
          WHERE con.contype = 'f' AND n.nspname = 'private' AND rel.relname = ANY($1::text[])
            AND fn.nspname = 'public' AND frel.relname = 'users'
          ORDER BY rel.relname`,
        [['research_collections', 'research_threads', 'visit_document_drafts']],
      ),
    );
    assert.deepEqual(rows.map((r) => r.t), ['research_collections', 'research_threads', 'visit_document_drafts']);
    for (const fk of rows) {
      assert.equal(fk.column, 'physician_id', `${fk.t} must key on the physician row`);
      assert.equal(fk.referenced_column, 'id');
      assert.equal(fk.on_delete, 'c', `${fk.t} must declare ON DELETE CASCADE so account closure removes it`);
    }
  });
});
