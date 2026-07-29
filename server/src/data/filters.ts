import type { ParamBuilder } from '../authz/scopes.js';

export class BadRequest extends Error {
  readonly status = 400;
}

/**
 * Identifiers cannot be bound as parameters, so every column and table name
 * that reaches SQL passes through here. The pattern forbids quotes entirely,
 * which is what makes the double-quoting below safe rather than merely
 * plausible. Anything not matching is rejected instead of sanitised — silently
 * stripping characters from an identifier turns an attack into a confusing bug.
 */
const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

export function quoteIdent(name: string): string {
  if (!IDENTIFIER.test(name)) {
    throw new BadRequest(`Invalid identifier: ${name}`);
  }
  return `"${name}"`;
}

/** The operator subset the frontend actually uses, measured from its call sites. */
const OPERATORS = {
  eq: '=',
  neq: '<>',
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
  like: 'LIKE',
  ilike: 'ILIKE',
} as const;

type Operator = keyof typeof OPERATORS;

function isOperator(op: string): op is Operator {
  return Object.hasOwn(OPERATORS, op);
}

/**
 * Parses one `column=op.value` filter into SQL. `is` and `in` are handled
 * separately because their right-hand sides are not plain bound scalars.
 */
export function parseFilter(
  column: string,
  raw: string,
  alias: string,
  params: ParamBuilder,
): string {
  const dot = raw.indexOf('.');
  if (dot === -1) throw new BadRequest(`Malformed filter for ${column}: ${raw}`);

  const op = raw.slice(0, dot);
  const value = raw.slice(dot + 1);
  const col = `${alias}.${quoteIdent(column)}`;

  if (op === 'is') {
    // Only the three values PostgREST allows; anything else would have to be
    // interpolated, since NULL/TRUE/FALSE cannot be bound as an operand of IS.
    if (value === 'null') return `${col} IS NULL`;
    if (value === 'not.null') return `${col} IS NOT NULL`;
    if (value === 'true') return `${col} IS TRUE`;
    if (value === 'false') return `${col} IS FALSE`;
    throw new BadRequest(`Unsupported 'is' operand: ${value}`);
  }

  if (op === 'in') {
    const inner = value.startsWith('(') && value.endsWith(')') ? value.slice(1, -1) : value;
    const items = inner.split(',').map(unquote).filter((v) => v.length > 0);
    if (items.length === 0) return 'false';
    // = ANY($n) binds the whole list as one array parameter, so the SQL shape
    // does not change with the number of items and cannot be grown unbounded.
    return `${col} = ANY(${params.add(items)})`;
  }

  if (op === 'not') {
    const dot2 = value.indexOf('.');
    if (dot2 === -1) throw new BadRequest(`Malformed 'not' filter: ${value}`);
    return `NOT (${parseFilter(column, value, alias, params)})`;
  }

  if (!isOperator(op)) throw new BadRequest(`Unsupported operator: ${op}`);

  return `${col} ${OPERATORS[op]} ${params.add(unquote(value))}`;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2
    ? trimmed.slice(1, -1)
    : trimmed;
}

/**
 * `or=(col.op.val,col.op.val)`. Split at depth zero so a value containing a
 * comma — an `in` list inside an `or`, for instance — is not torn in half.
 */
export function parseOr(raw: string, alias: string, params: ParamBuilder): string {
  const inner = raw.startsWith('(') && raw.endsWith(')') ? raw.slice(1, -1) : raw;
  const parts = splitTopLevel(inner);
  if (parts.length === 0) throw new BadRequest('Empty or() filter');

  const clauses = parts.map((part) => {
    const dot = part.indexOf('.');
    if (dot === -1) throw new BadRequest(`Malformed or() term: ${part}`);
    return parseFilter(part.slice(0, dot), part.slice(dot + 1), alias, params);
  });

  return `(${clauses.join(' OR ')})`;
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

export interface OrderTerm {
  column: string;
  ascending: boolean;
  nullsFirst: boolean | undefined;
}

/** `order=created_at.desc.nullslast,name.asc` */
export function parseOrder(raw: string): OrderTerm[] {
  return splitTopLevel(raw).map((term) => {
    const [column, ...modifiers] = term.split('.');
    if (!column) throw new BadRequest(`Malformed order term: ${term}`);
    quoteIdent(column); // validate early, with a clear error

    const lowered = modifiers.map((m) => m.toLowerCase());
    return {
      column,
      ascending: !lowered.includes('desc'),
      nullsFirst: lowered.includes('nullsfirst')
        ? true
        : lowered.includes('nullslast')
          ? false
          : undefined,
    };
  });
}

export function renderOrder(terms: OrderTerm[], alias: string): string {
  if (terms.length === 0) return '';
  const rendered = terms.map((t) => {
    const nulls =
      t.nullsFirst === undefined ? '' : t.nullsFirst ? ' NULLS FIRST' : ' NULLS LAST';
    return `${alias}.${quoteIdent(t.column)} ${t.ascending ? 'ASC' : 'DESC'}${nulls}`;
  });
  return ` ORDER BY ${rendered.join(', ')}`;
}
