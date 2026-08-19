import { BadRequest, quoteIdent } from './filters.js';

export interface Embed {
  /** Embedded table, e.g. `patients`. */
  table: string;
  /** Column on the parent row holding the foreign key. */
  localColumn: string;
  /** Column on the embedded table the key points at. */
  foreignColumn: string;
  columns: string[];
  /** `!inner` — drop parent rows with no match, rather than nesting null. */
  inner: boolean;
}

export interface ParsedSelect {
  columns: string[] | '*';
  embeds: Embed[];
}

/**
 * Allowed resource embeddings, keyed by the embedded table name.
 *
 * PostgREST infers these from foreign keys; here they are declared. That is
 * deliberate — an inferred join is another place a caller can reach data the
 * route's authorization never considered. Only the embeds the frontend actually
 * uses are listed (all 14 call sites embed `patients`), and anything else is
 * rejected rather than guessed at.
 */
const ALLOWED_EMBEDS: Record<string, { localColumn: string; foreignColumn: string }> = {
  patients: { localColumn: 'patient_id', foreignColumn: 'id' },
  payers: { localColumn: 'payer_id', foreignColumn: 'id' },
  claims: { localColumn: 'claim_id', foreignColumn: 'id' },
};

/** Parses `*`, `a,b,c`, or `*,patients(first_name,last_name)`. */
export function parseSelect(raw: string | undefined): ParsedSelect {
  if (!raw || raw.trim() === '*') return { columns: '*', embeds: [] };

  const columns: string[] = [];
  const embeds: Embed[] = [];

  for (const part of splitTopLevel(raw)) {
    const openParen = part.indexOf('(');

    if (openParen === -1) {
      if (part === '*') {
        columns.push('*');
      } else {
        quoteIdent(part);
        columns.push(part);
      }
      continue;
    }

    if (!part.endsWith(')')) throw new BadRequest(`Malformed embed: ${part}`);

    // Trimmed because the frontend writes these across several lines:
    //   select(`*,
    //     payers (name)
    //   `)
    // splitTopLevel trims the part, but the space between the relation name and
    // its parenthesis is inside the part, so `payers (name)` looked up the
    // embed under the name "payers " and was rejected as not permitted.
    let name = part.slice(0, openParen).trim();
    const inner = name.endsWith('!inner');
    if (inner) name = name.slice(0, -'!inner'.length);

    const relation = ALLOWED_EMBEDS[name];
    if (!relation) throw new BadRequest(`Embedding '${name}' is not permitted`);

    const embedColumns = part
      .slice(openParen + 1, -1)
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    if (embedColumns.length === 0) throw new BadRequest(`Embed '${name}' selects no columns`);
    embedColumns.forEach(quoteIdent);

    embeds.push({
      table: name,
      localColumn: relation.localColumn,
      foreignColumn: relation.foreignColumn,
      columns: embedColumns,
      inner,
    });
  }

  return {
    columns: columns.length === 0 || columns.includes('*') ? '*' : columns,
    embeds,
  };
}

export function renderProjection(parsed: ParsedSelect, alias: string): string {
  const base =
    parsed.columns === '*'
      ? `${alias}.*`
      : parsed.columns.map((c) => `${alias}.${quoteIdent(c)}`).join(', ');

  const embedded = parsed.embeds.map(
    (e, i) => `emb_${i}.data AS ${quoteIdent(e.table)}`,
  );

  return [base, ...embedded].join(', ');
}

/**
 * Each embed becomes a LATERAL subquery returning a single jsonb object, which
 * matches the nested shape PostgREST produced and therefore keeps the frontend
 * code that reads `row.patients.first_name` working unchanged.
 *
 * `scopeSql` is the embedded table's own authorization scope. Applying it here
 * means an embed cannot be used to read a row the caller could not have
 * selected directly.
 */
export function renderEmbedJoins(
  embeds: Embed[],
  parentAlias: string,
  scopeFor: (table: string, alias: string) => string,
): string {
  return embeds
    .map((e, i) => {
      const embedAlias = `e_${i}`;
      const cols = e.columns.map((c) => `${embedAlias}.${quoteIdent(c)}`).join(', ');
      const scope = scopeFor(e.table, embedAlias);
      const join = e.inner ? 'JOIN' : 'LEFT JOIN';

      return `${join} LATERAL (
        SELECT to_jsonb(sub) AS data
          FROM (SELECT ${cols}
                  FROM public.${quoteIdent(e.table)} ${embedAlias}
                 WHERE ${embedAlias}.${quoteIdent(e.foreignColumn)} = ${parentAlias}.${quoteIdent(e.localColumn)}
                   AND (${scope})
                 LIMIT 1) sub
      ) emb_${i} ON true`;
    })
    .join('\n');
}

function splitTopLevel(input: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = '';

  for (const ch of input) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;

    if (ch === ',' && depth === 0) {
      if (current.trim()) out.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}
