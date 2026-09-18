/**
 * Fails when frontend code queries a table or column the database does not have.
 *
 *   npm run check:queries
 *
 * WHY THIS IS NOT THE TYPE CHECKER'S JOB, EVEN THOUGH IT LOOKS LIKE IT
 *
 * `platform.from('practices').eq('owner_id', id)` is typed, and `owner_id` has
 * never existed. Four call sites did exactly that and every one type-checked
 * green, for two reasons that both have to be closed:
 *
 *   1. types.ts was hand-written, so it was a claim about the schema rather
 *      than a description of it. scripts/generate-types.ts fixes that half.
 *   2. Where the types were inconvenient, call sites wrote `(platform as any)`.
 *      There are dozens. A cast is a request to stop checking, and tsc grants
 *      it — so however correct types.ts becomes, it cannot see these.
 *
 * This script reads the syntax, not the types, so a cast buys nothing: the
 * string literal `'owner_id'` is still a string literal in the AST.
 *
 * WHAT IT VALIDATES
 *
 *   table       from('x')  — must exist in the database AND be exposed by the
 *                            authz registry, because the data route answers
 *                            "No such resource" for anything unregistered,
 *                            whatever the schema says
 *   columns     select(), eq/neq/gt/gte/lt/lte/like/ilike/is/in/contains/
 *               overlaps/order/not, match({...}), the keys of insert/update/
 *               upsert object literals, and upsert's onConflict list
 *   embeds      select('*, patients(...)') is parsed by the SERVER'S OWN
 *               parseSelect, so this check cannot drift from what the route
 *               actually accepts
 *   rpc         rpc('f', {...}) against the allowlist in src/data/rpc.ts, and
 *               its argument names against that function's declared parameters
 *
 * WHAT IT DELIBERATELY DOES NOT VALIDATE, AND WHY IT SAYS SO OUT LOUD
 *
 * A column name assembled at runtime — a variable, an interpolated template —
 * is not knowable from the syntax. Those are skipped, but the count is printed
 * on every run and `--strict` turns a skip into a failure. A checker that
 * quietly analyses 60% of call sites while reporting "no problems" is the same
 * class of defect it is here to catch: verification that checks less than it
 * appears to.
 */
import pg from 'pg';
import { databaseTls } from '../src/databaseTls.js';
import ts from 'typescript';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registeredTables } from '../src/authz/policies.js';
import { parseSelect } from '../src/data/select.js';
import { FUNCTIONS } from '../src/data/rpc.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SRC = join(ROOT, 'src');

const url = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error('check-queries: DATABASE_ADMIN_URL or DATABASE_URL is required');
  process.exit(2);
}

const strict = process.argv.includes('--strict');

interface Problem {
  file: string;
  line: number;
  message: string;
}

const problems: Problem[] = [];
const skipped: Problem[] = [];

/** Methods whose first argument is a column name. */
const COLUMN_FIRST_ARG = new Set([
  'eq', 'neq', 'gt', 'gte', 'lt', 'lte',
  'like', 'ilike', 'is', 'in', 'contains', 'containedBy', 'overlaps',
  'order', 'not',
]);

/** Methods taking a row (or rows) whose keys are columns. */
const ROW_ARG = new Set(['insert', 'update', 'upsert']);

/** Chain methods that reference no column at all. */
const COLUMNLESS = new Set([
  'select', 'single', 'maybeSingle', 'limit', 'range', 'then', 'catch', 'finally',
  'delete', 'csv', 'explain', 'abortSignal', 'returns', 'throwOnError', 'or', 'match', 'rpc',
]);

const client = new pg.Client({ connectionString: url, ssl: databaseTls() });
await client.connect();

const { rows } = await client.query<{ table_name: string; column_name: string }>(`
  SELECT c.table_name, c.column_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
   WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'`);

await client.end();

const schema = new Map<string, Set<string>>();
for (const row of rows) {
  let cols = schema.get(row.table_name);
  if (!cols) schema.set(row.table_name, (cols = new Set()));
  cols.add(row.column_name);
}

const exposed = new Set(registeredTables());

// The guard on the guard. If the schema query returns nothing — wrong database,
// empty database, migrations never applied — every table below would be
// reported as missing, or, if the reporting were lenient, nothing would be
// reported at all. Neither is a check.
if (schema.size < 50) {
  console.error(
    `check-queries: the database has only ${schema.size} public tables, which cannot be right.\n` +
      '  Point DATABASE_ADMIN_URL at a migrated database. Refusing to report\n' +
      '  results that would be meaningless either way.',
  );
  process.exit(2);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.tsx?$/.test(e.name))
    .map((e) => join(e.parentPath ?? dir, e.name));
}

/** Text of a string literal, or undefined when the value is not static. */
function literal(node: ts.Node | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isStringLiteralLike(node) && !ts.isTemplateExpression(node)) return node.text;
  return undefined;
}

/** Strips `as any`, `as unknown`, parens and `!` to find the real expression. */
function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  for (;;) {
    if (ts.isParenthesizedExpression(current)) current = current.expression;
    else if (ts.isAsExpression(current) || ts.isTypeAssertionExpression(current)) current = current.expression;
    else if (ts.isNonNullExpression(current)) current = current.expression;
    else return current;
  }
}

for (const file of sourceFiles(SRC)) {
  const text = readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const shown = relative(ROOT, file);

  // `from(TABLE)` where TABLE is a local const array of names. Two of these
  // drive work that must cover every table in the list — PatientMergeDialog
  // moves rows across ten tables before deleting a patient, and
  // patientAccessExport assembles the bundle a PHIPA access request returns —
  // so leaving them unchecked would leave the highest-consequence loops in the
  // codebase as the ones this script cannot see.
  const constantTables = new Map<string, string[]>();
  const ambiguous = new Set<string>();
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const init = unwrap(node.initializer);
      if (ts.isArrayLiteralExpression(init)) {
        const names: string[] = [];
        let complete = true;
        for (const element of init.elements) {
          const value = unwrap(element);
          const direct = literal(value);
          if (direct !== undefined) {
            names.push(direct);
            continue;
          }
          // { key: ..., table: "patient_problems" }
          if (ts.isObjectLiteralExpression(value)) {
            const entry = value.properties.find(
              (property) => ts.isPropertyAssignment(property) && propertyName(property) === 'table',
            );
            const name = entry && ts.isPropertyAssignment(entry) ? literal(entry.initializer) : undefined;
            if (name !== undefined) {
              names.push(name);
              continue;
            }
          }
          complete = false;
          break;
        }
        if (complete && names.length > 0) bind(node.name.text, names);
      }
    }

    // `from(x)` names the loop variable, not the array, so the binding has to
    // be followed through the iteration that produced it. Two shapes, which are
    // the two the codebase uses; anything else stays unresolved and is counted
    // as skipped rather than assumed.
    if (ts.isForOfStatement(node)) {
      const list = listFor(node.expression);
      if (list && ts.isVariableDeclarationList(node.initializer)) {
        const declaration = node.initializer.declarations[0];
        if (declaration && ts.isIdentifier(declaration.name)) bind(declaration.name.text, list);
      }
    }

    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      (node.expression.name.text === 'map' || node.expression.name.text === 'forEach')
    ) {
      const list = listFor(node.expression.expression);
      const callback = node.arguments[0];
      const parameter =
        callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))
          ? callback.parameters[0]
          : undefined;
      if (list && parameter) {
        if (ts.isIdentifier(parameter.name)) {
          bind(parameter.name.text, list);
        } else if (ts.isObjectBindingPattern(parameter.name)) {
          // `({ key, table }) => …` — only `table` holds what was collected.
          for (const element of parameter.name.elements) {
            const property = element.propertyName ?? element.name;
            if (ts.isIdentifier(property) && property.text === 'table' && ts.isIdentifier(element.name)) {
              bind(element.name.text, list);
            }
          }
        }
      }
    }

    ts.forEachChild(node, collect);
  };

  /**
   * One name, one list. A name bound twice to different lists is ambiguous —
   * `table` is a plausible identifier for two unrelated things in one file —
   * and resolving it to either would be a guess, so it is unresolved instead.
   */
  function bind(name: string, list: string[]): void {
    const existing = constantTables.get(name);
    if (existing && existing.join() !== list.join()) {
      ambiguous.add(name);
      return;
    }
    constantTables.set(name, list);
  }

  function listFor(expression: ts.Expression): string[] | undefined {
    const value = unwrap(expression);
    return ts.isIdentifier(value) ? constantTables.get(value.text) : undefined;
  }

  collect(source);
  for (const name of ambiguous) constantTables.delete(name);

  const at = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const fail = (node: ts.Node, message: string) => problems.push({ file: shown, line: at(node), message });
  const skip = (node: ts.Node, message: string) => skipped.push({ file: shown, line: at(node), message });

  /** Validates one column reference against the table's real columns. */
  const column = (table: string, name: string, node: ts.Node) => {
    const columns = schema.get(table);
    if (!columns || columns.has(name)) return;
    fail(node, `${table} has no column "${name}"`);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const receiver = unwrap(node.expression.expression);

      if (method === 'rpc' && ts.isIdentifier(receiver) && receiver.text === 'api') {
        checkRpc(node);
      } else if (
        method === 'from' &&
        ts.isIdentifier(receiver) &&
        receiver.text === 'api' // excludes Array.from, Buffer.from and storage.from
      ) {
        checkChain(node);
      }
    }
    ts.forEachChild(node, visit);
  };

  function checkRpc(call: ts.CallExpression): void {
    const name = literal(call.arguments[0]);
    if (name === undefined) return void skip(call, 'rpc() name is not a string literal');

    const spec = FUNCTIONS[name];
    if (!spec) {
      return void fail(
        call,
        `rpc("${name}") is not in the allowlist in server/src/data/rpc.ts, so the route answers 404`,
      );
    }

    const args = call.arguments[1];
    if (!args) return;
    if (!ts.isObjectLiteralExpression(args)) return void skip(call, `rpc("${name}") arguments are not an object literal`);

    for (const property of args.properties) {
      const key = propertyName(property);
      if (key === undefined) {
        skip(property, `rpc("${name}") has an argument whose name is not static`);
        continue;
      }
      if (!spec.params.includes(key)) {
        fail(property, `rpc("${name}") has no parameter "${key}"`);
      }
    }
  }

  /** Walks the fluent chain hanging off `.from('table')`. */
  function checkChain(from: ts.CallExpression): void {
    const argument = from.arguments[0];
    const direct = literal(argument);
    const tables =
      direct !== undefined
        ? [direct]
        : argument && ts.isIdentifier(unwrap(argument))
          ? constantTables.get((unwrap(argument) as ts.Identifier).text)
          : undefined;

    if (!tables) return void skip(from, 'from() table is not a string literal');

    for (const table of tables) checkOne(from, table);
  }

  function checkOne(from: ts.CallExpression, table: string): void {
    if (!schema.has(table)) {
      return void fail(from, `no table "${table}" in the database`);
    }
    if (!exposed.has(table)) {
      return void fail(
        from,
        `"${table}" has no entry in the authz registry (server/src/authz/policies.ts), ` +
          'so every request for it is refused with "No such resource"',
      );
    }

    let node: ts.Node = from;
    while (
      node.parent &&
      ts.isPropertyAccessExpression(node.parent) &&
      node.parent.expression === node &&
      node.parent.parent &&
      ts.isCallExpression(node.parent.parent) &&
      node.parent.parent.expression === node.parent
    ) {
      const call = node.parent.parent;
      checkMethod(table, node.parent.name.text, call);
      node = call;
    }
  }

  function checkMethod(table: string, method: string, call: ts.CallExpression): void {
    if (method === 'select') {
      const raw = literal(call.arguments[0]);
      if (call.arguments.length > 0 && raw === undefined) {
        return void skip(call, `${table}.select() argument is not a string literal`);
      }
      if (raw === undefined) return; // select() with no argument is select('*')

      let parsed;
      try {
        parsed = parseSelect(raw);
      } catch (error) {
        return void fail(call, `${table}.select("${raw}"): ${(error as Error).message}`);
      }
      if (parsed.columns !== '*') {
        for (const name of parsed.columns) column(table, name, call);
      }
      for (const embed of parsed.embeds) {
        // The embed is rendered as a LATERAL join on
        // parent.localColumn = embedded.foreignColumn, so the parent needs that
        // column. An embed permitted in the abstract is still broken SQL on a
        // table that has no key to join by.
        if (!schema.get(table)?.has(embed.localColumn)) {
          fail(
            call,
            `${table}.select() embeds ${embed.table}, which joins on ${table}.${embed.localColumn} — ` +
              `a column ${table} does not have`,
          );
        }
        if (!exposed.has(embed.table)) {
          fail(call, `embedded table "${embed.table}" has no entry in the authz registry`);
        }
        for (const name of embed.columns) column(embed.table, name, call);
      }
      return;
    }

    if (method === 'or') {
      for (const name of orColumns(call.arguments[0])) {
        if (name === null) skip(call, `${table}.or() has a term whose column is interpolated`);
        else column(table, name, call);
      }
      return;
    }

    if (method === 'match') {
      const arg = call.arguments[0];
      if (!arg || !ts.isObjectLiteralExpression(arg)) {
        return void skip(call, `${table}.match() argument is not an object literal`);
      }
      for (const property of arg.properties) {
        const key = propertyName(property);
        if (key === undefined) skip(property, `${table}.match() has a non-static key`);
        else column(table, key, call);
      }
      return;
    }

    if (COLUMN_FIRST_ARG.has(method)) {
      const name = literal(call.arguments[0]);
      if (name === undefined) return void skip(call, `${table}.${method}() column is not a string literal`);
      // `.order('a', {...})` and `.eq('a', v)` both name exactly one column.
      return void column(table, name, call);
    }

    if (ROW_ARG.has(method)) {
      for (const row of rowLiterals(call.arguments[0])) {
        if (row === null) {
          skip(call, `${table}.${method}() payload is not an object literal`);
          continue;
        }
        for (const property of row.properties) {
          const key = propertyName(property);
          if (key === undefined) skip(property, `${table}.${method}() has a non-static key`);
          else column(table, key, call);
        }
      }

      // upsert(rows, { onConflict: 'a,b' }) names columns too.
      const options = call.arguments[1];
      if (options && ts.isObjectLiteralExpression(options)) {
        for (const property of options.properties) {
          if (!ts.isPropertyAssignment(property) || propertyName(property) !== 'onConflict') continue;
          const raw = literal(property.initializer);
          if (raw === undefined) {
            skip(property, `${table}.${method}() onConflict is not a string literal`);
            continue;
          }
          for (const name of raw.split(',').map((c) => c.trim()).filter(Boolean)) {
            column(table, name, property);
          }
        }
      }
      return;
    }

    if (!COLUMNLESS.has(method)) {
      skip(call, `${table}.${method}() is not a method this checker understands`);
    }
  }

  visit(source);
}

/** Property key when it is written literally, undefined when computed or spread. */
function propertyName(property: ts.ObjectLiteralElementLike): string | undefined {
  if (ts.isSpreadAssignment(property)) return undefined;
  const name = property.name;
  if (!name) return undefined;
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return undefined;
}

/** insert() takes a row or an array of rows; `null` marks one that is not static. */
function rowLiterals(arg: ts.Expression | undefined): (ts.ObjectLiteralExpression | null)[] {
  if (!arg) return [];
  const value = unwrap(arg);
  if (ts.isObjectLiteralExpression(value)) return [value];
  if (ts.isArrayLiteralExpression(value)) {
    return value.elements.map((e) => {
      const element = unwrap(e);
      return ts.isObjectLiteralExpression(element) ? element : null;
    });
  }
  return [null];
}

/**
 * Columns named by `.or('a.eq.1,b.gt.2')`.
 *
 * Templates are the common form — `` `sender_id.eq.${user.id}` `` — and the
 * column is in the literal text before the first substitution, so it is
 * readable. A term whose column part would come from a substitution yields
 * `null` and is reported as skipped rather than guessed at.
 */
function orColumns(arg: ts.Expression | undefined): (string | null)[] {
  if (!arg) return [];
  const value = unwrap(arg);

  // U+0000 cannot appear in an identifier, so a term containing it is a term
  // whose column was interpolated.
  let text: string;
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) {
    text = value.text;
  } else if (ts.isTemplateExpression(value)) {
    text = value.head.text + value.templateSpans.map((s) => `\0${s.literal.text}`).join('');
  } else {
    return [null];
  }

  return text.split(',').map((term) => {
    const name = term.trim().split('.')[0];
    if (!name || name.includes('\0')) return null;
    return name;
  });
}

const files = sourceFiles(SRC).length;

for (const problem of problems) {
  console.error(`  ${problem.file}:${problem.line}  ${problem.message}`);
}

if (strict) {
  for (const problem of skipped) {
    console.error(`  ${problem.file}:${problem.line}  not statically checkable: ${problem.message}`);
  }
}

const failures = problems.length + (strict ? skipped.length : 0);

if (failures > 0) {
  console.error(
    `\ncheck-queries: ${failures} problem(s) across ${files} files.\n\n` +
      '  Each line above is a query that cannot succeed at runtime. A cast to\n' +
      '  `any` is why the type checker did not catch it.\n',
  );
  process.exit(1);
}

console.log(
  `check-queries: ${files} files checked against ${schema.size} tables` +
    (skipped.length > 0 ? `, ${skipped.length} reference(s) not statically checkable (--strict to list)` : ''),
);
