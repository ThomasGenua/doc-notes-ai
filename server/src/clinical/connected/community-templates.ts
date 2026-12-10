import { z } from 'zod';
import type { Actor } from '../../db.js';
import { readSections, MAX_SECTIONS, MAX_HEADING_CHARS, MAX_INSTRUCTION_CHARS } from '../../ai/sections.js';
import { practiceTransaction } from './practice-work.js';
import { digest, id, parse, WorkflowError } from './shared.js';

const region = z.enum(['CA', 'US', 'GB', 'international']);
const fields = 'id,name,version,headings,instructions,specialty,region,state';
const reviewedInstructions = z
  .object({
    name: z.string().max(160),
    headings: z.array(z.string().max(MAX_HEADING_CHARS)).min(1).max(MAX_SECTIONS),
    instructions: z.array(z.string().max(MAX_INSTRUCTION_CHARS)).min(1).max(MAX_SECTIONS),
  })
  .strict();
export async function communityTemplates(actor: Actor, action: string, raw: unknown) {
  return practiceTransaction(actor, async (tx) => {
    const clinician = await tx.query(
      "SELECT 1 FROM public.users WHERE id=$1 AND is_active AND platform_role='doctor'",
      [actor.userId],
    );
    if (!clinician.rowCount)
      throw new WorkflowError(403, 'The community library is available to clinician accounts.');
    if (action === 'browse') {
      const b = parse(
        z
          .object({
            query: z.string().trim().max(120),
            region: region.optional(),
            mine: z.boolean().optional(),
            offset: z.number().int().min(0).max(50000).optional(),
          })
          .strict(),
        raw,
      );
      const rows = (
        await tx.query(
          `SELECT ${fields} FROM private.community_templates
        WHERE (CASE WHEN $1 THEN author_id=$2 ELSE state='published' END)
        AND ($3::text IS NULL OR region=$3) AND (strpos(lower(name||' '||specialty||' '||headings::text),lower($4))>0)
        ORDER BY name,id LIMIT 21 OFFSET $5`,
          [b.mine ?? false, actor.userId, b.region ?? null, b.query, b.offset ?? 0],
        )
      ).rows;
      return { items: rows.slice(0, 20), more: rows.length > 20 };
    }
    if (action === 'submit') {
      const b = parse(
        z
          .object({
            sourceId: id,
            specialty: z.string().trim().min(2).max(80),
            region,
            shareHeadings: z.literal(true),
            shareInstructions: reviewedInstructions.optional(),
          })
          .strict(),
        raw,
      );
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [b.sourceId]);
      const source = (
        await tx.query(
          'SELECT name,sections FROM public.note_templates WHERE id=$1 AND physician_id=$2 AND archived_at IS NULL',
          [b.sourceId, actor.userId],
        )
      ).rows[0];
      if (!source) throw new WorkflowError(404, 'Choose an active note template you own.');
      const sections = readSections(source.sections).sections;
      if (!sections || !source.name.trim() || source.name.length > 160)
        throw new WorkflowError(422, 'This template needs a name and valid headings.');
      const headings = sections.map((s) => s.heading);
      const instructions = b.shareInstructions ? sections.map((s) => s.instruction ?? '') : [];
      if (
        b.shareInstructions &&
        digest(b.shareInstructions) !== digest({ name: source.name, headings, instructions })
      )
        throw new WorkflowError(
          409,
          'The template changed. Review the current title, headings and instructions before sharing.',
        );
      const hash = digest([
        source.name,
        headings,
        b.specialty,
        b.region,
        ...(instructions.length ? [instructions] : []),
      ]);
      const latest = (
        await tx.query(
          'SELECT id,version,content_hash,state FROM private.community_templates WHERE source_id=$1 AND author_id=$2 ORDER BY version DESC LIMIT 1',
          [b.sourceId, actor.userId],
        )
      ).rows[0];
      if (latest?.content_hash === hash && ['pending', 'published'].includes(latest.state))
        return { id: latest.id, state: latest.state };
      return (
        await tx.query(
          `INSERT INTO private.community_templates(author_id,source_id,version,name,headings,specialty,region,content_hash,instructions)
        VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9) RETURNING id,state`,
          [
            actor.userId,
            b.sourceId,
            (latest?.version ?? 0) + 1,
            source.name,
            JSON.stringify(headings),
            b.specialty,
            b.region,
            hash,
            instructions,
          ],
        )
      ).rows[0];
    }
    const b = parse(z.object({ id }).strict(), raw);
    if (action === 'withdraw') {
      const source = (
        await tx.query('SELECT source_id FROM private.community_templates WHERE id=$1 AND author_id=$2', [
          b.id,
          actor.userId,
        ])
      ).rows[0];
      if (!source) throw new WorkflowError(404, 'Submission not found.');
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [source.source_id]);
      const withdrawn = await tx.query(
        "UPDATE private.community_templates SET state='withdrawn' WHERE id=$1 AND author_id=$2 RETURNING id,state",
        [b.id, actor.userId],
      );
      if (!withdrawn.rowCount) throw new WorkflowError(404, 'Submission not found.');
      return withdrawn.rows[0];
    }
    if (action !== 'adopt') throw new WorkflowError(404, 'Unknown template action.');
    const source = (
      await tx.query("SELECT source_id FROM private.community_templates WHERE id=$1 AND state='published'", [
        b.id,
      ])
    ).rows[0];
    if (!source) throw new WorkflowError(409, 'This version is no longer published.');
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [source.source_id]);
    const item = (
      await tx.query(`SELECT ${fields} FROM private.community_templates WHERE id=$1 AND state='published'`, [
        b.id,
      ])
    ).rows[0];
    if (!item) throw new WorkflowError(409, 'This version is no longer published.');
    const key = digest(['community-template', actor.userId, b.id]).slice(0, 32);
    const copy = await tx.query(
      `INSERT INTO public.note_templates(id,physician_id,name,sections) VALUES($1,$2,$3,$4::jsonb)
      ON CONFLICT(id) DO NOTHING RETURNING id`,
      [
        key,
        actor.userId,
        item.name + ' (v' + item.version + ')',
        JSON.stringify(
          item.headings.map((heading: string, index: number) => ({
            heading,
            ...(item.instructions[index] && { instruction: item.instructions[index] }),
          })),
        ),
      ],
    );
    if (
      !copy.rowCount &&
      !(
        await tx.query(
          'SELECT 1 FROM public.note_templates WHERE id=$1 AND physician_id=$2 AND archived_at IS NULL',
          [key, actor.userId],
        )
      ).rowCount
    )
      throw new WorkflowError(409, 'Your copy of this version has been archived.');
    return { adopted: true };
  });
}
