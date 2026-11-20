/**
 * Generates the `Tables` block of src/integrations/platform/types.ts from the
 * applied schema.
 *
 *   npm run generate:types     rewrite the file
 *   npm run check:types        fail if the file disagrees with the database
 *
 * This exists because the file was hand-edited, and a hand-edited type
 * definition is a claim about the database that nothing checks. Where the two
 * disagreed, TypeScript agreed with the UI and the production schema agreed
 * with neither: `practices.owner_id` was declared and used by four call sites,
 * and does not exist — every one of them type-checked green and returned
 * `column t.owner_id does not exist` at runtime. Nothing in the build could
 * have caught it, because the claim and the code checking the claim were the
 * same file.
 *
 * WHAT IS GENERATED, AND WHAT IS NOT
 *
 * Only the `Tables` block — the part that describes the database. The file's
 * prologue (the `Json` type, the `Database` opening) and its epilogue (the
 * empty Views/Functions/Enums/CompositeTypes and ~130 lines of platform-js
 * generic helpers) are kept verbatim from the existing file. Reproducing those
 * helpers here would be copying boilerplate that has nothing to do with the
 * schema, and getting one of them subtly wrong would break every call site for
 * no gain.
 *
 * So this is not "regenerate the whole file from scratch". It is: the part
 * that makes claims about tables and columns is derived from the tables and
 * columns, and CI fails if anyone edits it by hand.
 *
 * INSERT/UPDATE OPTIONALITY follows what platform-js itself emits, confirmed
 * against the rows that were already in the file before it was generated:
 *
 *   Row     every column; `| null` when the column is nullable
 *   Insert  optional when the column is nullable, has a default, or is
 *           generated; required otherwise
 *   Update  everything optional
 *
 * WHICH TABLES. The intersection of what the database has and what the API
 * exposes (the authz registry in src/authz/policies.ts) — because types.ts
 * describes what the frontend can actually query, and those are two different
 * sets. The database also holds auth internals, the migration ledger and the
 * cron ledger, which the frontend must never reach; and the registry is the
 * allowlist the data route enforces, so a table absent from it answers "No
 * such resource" no matter what the types say.
 *
 * That mattered in practice: types.ts declared `hl7_message_log`, which had no
 * registry entry, so HL7LabInterfaceView's write to it was refused for every
 * user — and the write did not check its error, so the ACK trail silently
 * never existed while the screen reported success. Generating from the
 * intersection makes that shape of mistake a compile error instead.
 */
import pg from 'pg';
import { databaseTls } from '../src/databaseTls.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { registeredTables } from '../src/authz/policies.js';

const TYPES_FILE = fileURLToPath(new URL('../../src/lib/api/database.types.ts', import.meta.url));

const url = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error('generate-types: DATABASE_ADMIN_URL or DATABASE_URL is required');
  process.exit(2);
}

const checkOnly = process.argv.includes('--check');

interface Column {
  table: string;
  name: string;
  dataType: string;
  udtName: string;
  nullable: boolean;
  hasDefault: boolean;
  isGenerated: boolean;
}

interface ForeignKey {
  table: string;
  name: string;
  columns: string[];
  referencedTable: string;
  referencedColumns: string[];
  isOneToOne: boolean;
}

/**
 * Postgres type to TypeScript type.
 *
 * Deliberately explicit rather than a permissive default: an unrecognised type
 * throws instead of silently becoming `string`, because a wrong type here is
 * exactly the kind of quiet lie this generator exists to remove. Adding a
 * column of a new type is then a two-line change, made on purpose.
 */
function tsType(column: Column): string {
  if (column.dataType === 'ARRAY') {
    const element = column.udtName.replace(/^_/, '');
    return `${scalar(element, column)}[]`;
  }
  return scalar(column.udtName, column);
}

function scalar(udt: string, column: Column): string {
  switch (udt) {
    case 'text':
    case 'varchar':
    case 'bpchar':
    case 'citext':
    case 'uuid':
    case 'date':
    case 'time':
    case 'timetz':
    case 'timestamp':
    case 'timestamptz':
    case 'inet':
      return 'string';
    case 'int2':
    case 'int4':
    case 'int8':
    case 'float4':
    case 'float8':
    case 'numeric':
      return 'number';
    case 'bool':
      return 'boolean';
    case 'json':
    case 'jsonb':
      return 'Json';
    default:
      throw new Error(
        `generate-types: no TypeScript mapping for Postgres type "${udt}" ` +
          `(${column.table}.${column.name}). Add it to scalar() rather than letting it default.`,
      );
  }
}

const client = new pg.Client({ connectionString: url, ssl: databaseTls() });
await client.connect();

const { rows: columnRows } = await client.query<{
  table_name: string;
  column_name: string;
  data_type: string;
  udt_name: string;
  is_nullable: string;
  has_default: boolean;
  is_generated: boolean;
}>(`
  SELECT c.table_name,
         c.column_name,
         c.data_type,
         c.udt_name,
         c.is_nullable,
         (c.column_default IS NOT NULL) AS has_default,
         (c.is_identity = 'YES' OR c.is_generated <> 'NEVER') AS is_generated
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
   WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
   ORDER BY c.table_name, c.column_name`);

const columns: Column[] = columnRows.map((r) => ({
  table: r.table_name,
  name: r.column_name,
  dataType: r.data_type,
  udtName: r.udt_name,
  nullable: r.is_nullable === 'YES',
  hasDefault: r.has_default,
  isGenerated: r.is_generated,
}));

/**
 * Foreign keys, with isOneToOne decided by whether the referencing columns are
 * themselves covered by a unique constraint — which is what makes the relation
 * one-to-one rather than many-to-one.
 */
const { rows: fkRows } = await client.query<{
  table_name: string;
  constraint_name: string;
  columns: string[];
  referenced_table: string;
  referenced_columns: string[];
  is_one_to_one: boolean;
}>(`
  SELECT rel.relname AS table_name,
         con.conname::text AS constraint_name,
         array_agg(att.attname::text ORDER BY k.ord) AS columns,
         fref.relname::text AS referenced_table,
         array_agg(fatt.attname::text ORDER BY k.ord) AS referenced_columns,
         EXISTS (
           SELECT 1 FROM pg_constraint u
            WHERE u.conrelid = con.conrelid
              AND u.contype IN ('u', 'p')
              AND u.conkey @> con.conkey
              AND con.conkey @> u.conkey
         ) AS is_one_to_one
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace ns ON ns.oid = rel.relnamespace
    JOIN pg_class fref ON fref.oid = con.confrelid
    JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = k.attnum
    JOIN LATERAL unnest(con.confkey) WITH ORDINALITY AS fk(attnum, ord) ON fk.ord = k.ord
    JOIN pg_attribute fatt ON fatt.attrelid = con.confrelid AND fatt.attnum = fk.attnum
   WHERE con.contype = 'f' AND ns.nspname = 'public'
   GROUP BY rel.relname, con.conname, fref.relname, con.conrelid, con.conkey
   ORDER BY rel.relname, con.conname`);

const foreignKeys: ForeignKey[] = fkRows.map((r) => ({
  table: r.table_name,
  name: r.constraint_name,
  columns: r.columns,
  referencedTable: r.referenced_table,
  referencedColumns: r.referenced_columns,
  isOneToOne: r.is_one_to_one,
}));

await client.end();

const inDatabase = new Set(columns.map((c) => c.table));
const exposed = new Set(registeredTables());

// Exposed but absent from the database is a broken deployment, not a types
// problem, and it must not be papered over by silently emitting nothing.
const missing = [...exposed].filter((t) => !inDatabase.has(t)).sort();
if (missing.length > 0) {
  console.error(
    `generate-types: the authz registry exposes ${missing.length} table(s) the database does not have:\n` +
      missing.map((t) => `  - ${t}`).join('\n'),
  );
  process.exit(2);
}

const tables = [...inDatabase].filter((t) => exposed.has(t)).sort();

const lines: string[] = ['    Tables: {'];

for (const table of tables) {
  const own = columns.filter((c) => c.table === table);
  lines.push(`      ${table}: {`);

  const render = (mode: 'Row' | 'Insert' | 'Update') => {
    lines.push(`        ${mode}: {`);
    for (const column of own) {
      const base = tsType(column);
      const type = column.nullable ? `${base} | null` : base;
      const optional =
        mode === 'Update' ||
        (mode === 'Insert' && (column.nullable || column.hasDefault || column.isGenerated));
      lines.push(`          ${column.name}${optional ? '?' : ''}: ${type}`);
    }
    lines.push('        }');
  };

  render('Row');
  render('Insert');
  render('Update');

  const own_fks = foreignKeys.filter((f) => f.table === table);
  if (own_fks.length === 0) {
    lines.push('        Relationships: []');
  } else {
    lines.push('        Relationships: [');
    for (const fk of own_fks) {
      lines.push('          {');
      lines.push(`            foreignKeyName: "${fk.name}"`);
      lines.push(`            columns: [${fk.columns.map((c) => `"${c}"`).join(', ')}]`);
      lines.push(`            isOneToOne: ${fk.isOneToOne}`);
      lines.push(`            referencedRelation: "${fk.referencedTable}"`);
      lines.push(`            referencedColumns: [${fk.referencedColumns.map((c) => `"${c}"`).join(', ')}]`);
      lines.push('          },');
    }
    lines.push('        ]');
  }

  lines.push('      }');
}

lines.push('    }');

const generated = lines.join('\n');

// Splice into the existing file, keeping everything outside the Tables block.
const current = readFileSync(TYPES_FILE, 'utf8');
const start = current.indexOf('    Tables: {');
const end = current.indexOf('    Views: {');
if (start === -1 || end === -1 || end < start) {
  console.error(
    'generate-types: could not find the Tables block in types.ts.\n' +
      '  Expected a line "    Tables: {" followed later by "    Views: {".\n' +
      '  The generator is not running — fix this rather than ignoring it.',
  );
  process.exit(2);
}

// Compare exactly the same columns, defaults and types on a Windows checkout.
// Building the table block with LF unconditionally made an unchanged CRLF
// file fail --check and made a normal generation produce mixed line endings.
const eol = current.match(/\r?\n/)?.[0] ?? '\n';
const next = current.slice(0,start) + generated.replaceAll('\n',eol) + eol + current.slice(end);

if (checkOnly) {
  if (next === current) {
    console.log(`check-types: types.ts matches the schema (${tables.length} tables)`);
    process.exit(0);
  }
  console.error(
    '\ncheck-types: src/lib/api/database.types.ts does not match the applied schema.\n\n' +
      '  The file describes tables and columns that the migrations do not produce,\n' +
      '  or is missing ones they do. This is how a feature comes to type-check\n' +
      '  green against a schema nobody ever wrote.\n\n' +
      '  Run:  cd server && npm run generate:types\n',
  );
  process.exit(1);
}

writeFileSync(TYPES_FILE, next);
console.log(`generate-types: wrote ${tables.length} tables to src/lib/api/database.types.ts`);
