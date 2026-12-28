import { z } from 'zod';
import { buildNaturalPubmedQuery, pmidSchema } from './research-deep-helpers.js';
import { parse, WorkflowError } from './shared.js';

type Design = 'any' | 'trial' | 'review' | 'guideline';
type Round = { design: Design; query: string; count: number; ids: string[]; translation: string };
const result = z.object({
  esearchresult: z.object({
    idlist: z.array(pmidSchema).max(10),
    count: z.string().regex(/^\d+$/),
    querytranslation: z.string().max(12000).optional(),
  }),
});

// Interleave results so a broad high-volume query cannot crowd out other study designs.
// Only search the exact terms and date range the clinician approved. Never feed one result
// into a new search as free text, and never treat an unavailable search as a negative one.
export async function literatureRounds(
  body: { question: string; design: Design | 'combined'; since: string; maxResults: number },
  read: (query: string, limit: number) => Promise<string>,
) {
  const designs: Design[] =
    body.design === 'combined' ? ['guideline', 'review', 'trial', 'any'] : [body.design];
  const rounds: Round[] = [];
  for (const design of designs) {
    const query = buildNaturalPubmedQuery(body.question, design, body.since);
    const raw = await read(query, body.maxResults);
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new WorkflowError(502, 'PubMed search could not be read.');
    }
    const { esearchresult: r } = parse(result, data);
    const count = Number(r.count);
    if (!Number.isSafeInteger(count) || count < r.idlist.length || (count > 0 && !r.idlist.length))
      throw new WorkflowError(502, 'Incomplete PubMed response.');
    rounds.push({ design, query, count, ids: r.idlist, translation: r.querytranslation ?? query });
  }
  const unique = new Set<string>();
  for (let i = 0; i < body.maxResults; i++)
    for (const round of rounds) {
      const id = round.ids[i];
      if (id) unique.add(id);
    }
  const ids = [...unique].slice(0, body.maxResults);
  const manifest = rounds.map((r) => ({
    design: r.design,
    query: r.query,
    total: r.count,
    pmids: r.ids.filter((id) => ids.includes(id)),
  }));
  const first = rounds[0]!;
  const queryUsed =
    rounds.length === 1
      ? first.query
      : buildNaturalPubmedQuery(body.question, 'any', body.since) +
        ' [guideline / systematic review / randomized trial / all]';
  return {
    ids,
    manifest,
    queryUsed,
    queryTranslation: rounds.length === 1 ? first.translation : queryUsed,
    total: rounds.length === 1 ? String(first.count) : unique.size,
  };
}
