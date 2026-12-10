import { z } from 'zod';
import type { Actor } from '../../db.js';
import { licensedAccess as allowed, licensedBrief, licensedProcessor } from './licensed-brief.js';
import { practiceTransaction } from './practice-work.js';
import { id, parse, WorkflowError } from './shared.js';

// Retain explicit eligibility even on development installations whose SQL login bypasses RLS.

const reference = 'a.id,a.title,a.citation,a.url,a.version,g.publisher,g.ends_on::text AS "licensedThrough"';
export async function licensedResearch(actor: Actor, action: string, raw: unknown) {
  if (action === 'brief') return licensedBrief(actor, raw);
  return practiceTransaction(actor, async (tx) => {
    if (action === 'article') {
      const body = parse(z.object({ id }).strict(), raw);
      const article = (
        await tx.query(
          `SELECT ${reference},a.body FROM private.publisher_articles a
        JOIN private.publisher_grants g ON g.id=a.grant_id WHERE ${allowed} AND a.id=$2`,
          [actor.userId, body.id],
        )
      ).rows[0];
      if (!article)
        throw new WorkflowError(404, 'This article is unavailable under your current clinic licences.');
      return article;
    }
    if (action !== 'review') throw new WorkflowError(404, 'Unknown licensed research action.');
    const body = parse(
      z.object({ questions: z.array(z.string().trim().min(2).max(220)).min(1).max(4) }).strict(),
      raw,
    );
    const collections = (
      await tx.query(
        `SELECT DISTINCT publisher FROM private.publisher_grants g WHERE ${allowed} ORDER BY publisher`,
        [actor.userId],
      )
    ).rows.map((r) => r.publisher);
    const endpoint = licensedProcessor()?.endpoint ?? null;
    const results = [];
    for (const question of new Set(body.questions)) {
      const rows = (
        await tx.query(
          `WITH q AS (SELECT websearch_to_tsquery('simple',$2) AS terms),
        hits AS (SELECT ${reference},(g.processor_endpoint=$3) IS TRUE AS model_allowed,a.body,ts_rank_cd(a.search,q.terms) AS rank FROM private.publisher_articles a
          JOIN private.publisher_grants g ON g.id=a.grant_id CROSS JOIN q
          WHERE ${allowed} AND a.search @@ q.terms ORDER BY rank DESC,a.id LIMIT 6)
        SELECT h.id,h.title,h.citation,h.url,h.version,h.publisher,h."licensedThrough",h.model_allowed AS "modelAllowed",
          left(p.paragraph,1600) AS passage FROM hits h CROSS JOIN q
          CROSS JOIN LATERAL (SELECT paragraph FROM regexp_split_to_table(h.body,E'\\n+') WITH ORDINALITY AS b(paragraph,seq)
            WHERE btrim(paragraph)<>'' ORDER BY ts_rank_cd(to_tsvector('simple',paragraph),q.terms) DESC,seq LIMIT 1) p
          ORDER BY h.rank DESC,h.id`,
          [actor.userId, question, endpoint],
        )
      ).rows;
      results.push({ question, articles: rows });
    }
    return { collections, results };
  });
}
