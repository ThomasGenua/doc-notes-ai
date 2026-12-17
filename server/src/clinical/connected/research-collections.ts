import { z } from 'zod';
import { withActor, type Actor } from '../../db.js';
import { digest, id, parse, WorkflowError } from './shared.js';
import { pmidSchema } from './research-deep-helpers.js';

const text = z
  .string()
  .trim()
  .min(1)
  .regex(/^\P{Cc}+$/u);
const entry = z
  .object({
    pmid: pmidSchema,
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    title: text.max(500),
    read: z.boolean(),
    starred: z.boolean(),
  })
  .strict();
const save = z
  .object({
    id,
    title: text.min(2).max(100),
    entries: z
      .array(entry)
      .min(1)
      .max(100)
      .refine((a) => new Set(a.map((e) => e.pmid)).size === a.length),
    expectedVersion: z.int().nonnegative(),
    mutationId: id,
    noPatientData: z.literal(true),
  })
  .strict();
const remove = z.object({ id, expectedVersion: z.int().positive(), confirmed: z.literal(true) }).strict();

export function collectionAction(actor: Actor, action: string, raw: unknown) {
  return withActor(actor, async (tx) => {
    if (action === 'collection-list') {
      parse(z.object({}).strict(), raw);
      const result = await tx.query(
        `SELECT id,title,entries,version,updated_at FROM private.research_collections
         WHERE physician_id=$1 ORDER BY updated_at DESC,id`,
        [actor.userId],
      );
      return { items: result.rows };
    }
    if (action !== 'collection-save' && action !== 'collection-delete')
      throw new WorkflowError(400, 'Unknown research collection operation.');
    const body = action === 'collection-save' ? parse(save, raw) : parse(remove, raw);
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['research-collections:' + actor.userId]);
    const prior = (
      await tx.query<{ version: number; mutation_id: string; request_hash: string }>(
        'SELECT version,mutation_id,request_hash FROM private.research_collections WHERE physician_id=$1 AND id=$2 FOR UPDATE',
        [actor.userId, body.id],
      )
    ).rows[0];
    const hash = digest(body);
    if ('entries' in body && prior?.mutation_id === body.mutationId && hash === prior.request_hash)
      return { id: body.id, version: prior.version };
    if (
      (prior?.version ?? 0) !== body.expectedVersion ||
      ('entries' in body && prior?.mutation_id === body.mutationId)
    )
      throw new WorkflowError(409, 'This reading list changed. Reload it before editing.');
    const event = 'entries' in body ? (prior ? 'update' : 'insert') : 'delete';
    if ('entries' in body) {
      const params = [actor.userId, body.id, body.title, JSON.stringify(body.entries), body.mutationId, hash];
      if (prior) {
        await tx.query(
          `UPDATE private.research_collections SET title=$3,entries=$4::jsonb,version=version+1,
            mutation_id=$5,request_hash=$6,updated_at=now() WHERE physician_id=$1 AND id=$2`,
          params,
        );
      } else {
        const result = await tx.query(
          `INSERT INTO private.research_collections(physician_id,id,title,entries,mutation_id,request_hash)
          SELECT $1,$2,$3,$4::jsonb,$5,$6 WHERE
          (SELECT count(*) FROM private.research_collections WHERE physician_id=$1)<50 ON CONFLICT DO NOTHING`,
          params,
        );
        if (result.rowCount !== 1)
          throw new WorkflowError(409, 'Reload your reading lists. You can keep up to 50 lists.');
      }
    } else {
      await tx.query('DELETE FROM private.research_collections WHERE physician_id=$1 AND id=$2', [
        actor.userId,
        body.id,
      ]);
    }
    await tx.query(
      `INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id)
      VALUES ($1,$1,$2,'research_collections',$3)`,
      [actor.userId, event, body.id],
    );
    return { id: body.id, version: body.expectedVersion + 1 };
  });
}
