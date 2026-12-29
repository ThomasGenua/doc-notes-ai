import { Router, type Express, type Request } from 'express';
import { authenticate, requireRecordAccess } from '../middleware.js';
import { withActor, type Actor } from '../db.js';
import { ParamBuilder } from '../authz/scopes.js';
import { isTableExposed, scopeFor, type Action } from '../authz/policies.js';
import { BadRequest, parseFilter, parseOr, parseOrder, quoteIdent, renderOrder } from './filters.js';
import { encodeJson, jsonColumns } from './column-types.js';
import { parseSelect, renderEmbedJoins, renderProjection } from './select.js';
import { planLimitMessage, releaseUsage, reserveUsage } from '../billing/entitlements.js';
import { accessRefusal } from '../billing/access.js';

/** Query params that configure the request rather than filtering rows. */
// Direct chart and coverage reads used by the US documentation and biller workflows.
const US_AUDITED_TABLES = new Set(['patients','patient_notes','patient_insurance','patient_documents','prescriptions','lab_results','vitals','appointments']);
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'or', 'count', 'head', 'on_conflict']);

/**
 * The querystring parser returns an array when a key repeats — the
 * normal PostgREST shape for a range filter, e.g.
 * `?scheduled_at=gte.2024-01-01&scheduled_at=lt.2024-02-01`. Control params
 * (select, order, ...) are never legitimately repeated, so the first value
 * wins; filter values are handled separately in filterClauses, which ANDs
 * every repetition instead of collapsing them.
 */
type RawQuery = Record<string, string | string[] | undefined>;

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

class Forbidden extends Error {
  readonly status = 403;
}

/**
 * Setup is account state, not a paid chart. A 402 here is shown as "Setup
 * could not be loaded", or on the setup screen itself, which reads the
 * clinician's own profile and practice memberships before anyone has chosen
 * a plan, as "Your existing settings could not be loaded".
 */
const SETUP_READS = new Set(['profiles', 'practice_members']);
function allowSetupWithoutSubscription(request: Request, response: import('express').Response, next: import('express').NextFunction): void {
  const { table } = params(request);
  if (table === 'onboarding_progress' || (request.method === 'GET' && SETUP_READS.has(table))) {
    next();
    return;
  }
  requireRecordAccess(request, response, next);
}

export function dataRoutes(app: Express): void {
  const router = Router();

  router.get('/data/:table', authenticate, allowSetupWithoutSubscription, async (request, response) => {
    const { table } = params(request);
    const query = request.query as RawQuery;
    const p = new ParamBuilder();

    const parsed = parseSelect(single(query['select']));
    const projection = renderProjection(parsed, 't');
    const joins = renderEmbedJoins(parsed.embeds, 't', (embedTable, alias) =>
      scopeFor(embedTable, 'select', alias, request.actor, p),
    );

    const where = [
      scopeFor(table, 'select', 't', request.actor, p),
      ...filterClauses(query, 't', p),
    ];

    let sql = `SELECT ${projection} FROM public.${quoteIdent(table)} t\n${joins}\nWHERE ${where.join(' AND ')}`;

    // Snapshot before limitOffset() appends its own placeholders. The count
    // query below references only the WHERE parameters, and Postgres rejects a
    // bind whose parameter count does not match the statement's — passing the
    // full list would fail every counted query at runtime while compiling
    // perfectly.
    const whereParams = [...p.params];

    const order = single(query['order']);
    if (order) sql += renderOrder(parseOrder(order), 't');
    sql += limitOffset(query, p);

    // PostgREST's count/head convention, which platform-js's
    // .select(cols, { count: 'exact', head: true }) compiles to and which
    // AnalyticsView, DashboardView and ReportsView all depend on. Without it
    // the option was silently dropped: the caller got a page of rows instead
    // of a total, `count` came back undefined, and every stat tile rendered
    // whatever undefined formats to. `head` additionally means "do not send the
    // rows at all" — the point of the query is the number.
    const wantsCount = single(query['count']);
    const headOnly = single(query['head']) === 'true';

    let result: { rows: unknown[]; total: number | null };
    try {
    result = await withActor(request.actor, async (tx) => {
      // The count deliberately reuses `where` but not the LIMIT/OFFSET: a
      // caller asking how many patients they have wants the total, not
      // min(total, pageSize), which is exactly the bug that makes a paginated
      // dashboard plateau at its page size.
      const totalValue = wantsCount
        ? Number(
            (
              await tx.query<{ n: string }>(
                `SELECT count(*)::text AS n FROM public.${quoteIdent(table)} t\n${joins}\nWHERE ${where.join(' AND ')}`,
                whereParams,
              )
            ).rows[0]?.n ?? 0,
          )
        : null;

      const auditRead = US_AUDITED_TABLES.has(table) && (await tx.query(
        "SELECT country FROM private.preferred_practice($1)", [request.actor.userId])).rows[0]?.country === 'US';
      if (headOnly) {
        if (auditRead) await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,new_values)
          VALUES ($1,$1,'view',$2,'{"source":"count"}'::jsonb)`,[request.actor.userId,table]);
        return { rows: [] as unknown[], total: totalValue };
      }
      if (auditRead) {
        const patientColumn = table === 'patients' ? 'id' : 'patient_id';
        const auditSql = sql.replace('SELECT ', 'SELECT t.id AS "__record", t.' + patientColumn + ' AS "__patient", t.physician_id AS "__owner", ');
        const read = await tx.query(auditSql,[...p.params]);
        if (read.rowCount) {
          await tx.query(`INSERT INTO public.audit_logs(physician_id,actor_id,action,table_name,record_id,patient_id)
            SELECT owner,$1,'view',$2,record,patient FROM unnest($3::uuid[],$4::uuid[],$5::uuid[]) AS x(owner,record,patient)
            ORDER BY owner,record`,[request.actor.userId,table,read.rows.map(r=>r.__owner),read.rows.map(r=>r.__record),read.rows.map(r=>r.__patient)]);
        }
        for (const row of read.rows) { delete row.__record; delete row.__patient; delete row.__owner; }
        return { rows: read.rows, total: totalValue };
      }

      // Handout/task/template edits use updated_at as an exact optimistic-lock token.
      // pg's Date parser truncates microseconds on ordinary SELECTs; INSERT
      // and PATCH already return database JSON and keep them. Preserve the
      // same representation here without changing other tables' date APIs.
      const preserveVersion = table === 'patient_instructions' || table === 'tasks' || table === 'note_templates';
      const result = await tx.query(preserveVersion ? `SELECT to_jsonb(selected) AS row FROM (${sql}) selected` : sql, [...p.params]);
      return { rows: preserveVersion ? result.rows.map(row => row.row) : result.rows, total: totalValue };
    });
    } catch (error) {
      // The notification bell and alert banners query this table from every
      // screen. Schema drift on a deployment (a missing column or table) must
      // not turn each screen into a 500: log it loudly and answer an empty
      // list, flagged so the client and operators can tell it was degraded.
      // Every other failure, and every other table, keeps the normal handler.
      const code = (error as { code?: string } | null)?.code;
      if (table === 'clinical_alerts' && (code === '42703' || code === '42P01')) {
        request.log?.error({ err: error, table, code }, 'clinical_alerts query failed; returning an empty list');
        response.setHeader('X-GPTDoc-Degraded', 'clinical_alerts');
        response.setHeader('Access-Control-Expose-Headers', 'X-GPTDoc-Degraded');
        response.json([]);
        return;
      }
      throw error;
    }
    const { rows, total } = result;

    if (total !== null) {
      // Same header PostgREST uses, so the client parses one format.
      const upper = rows.length > 0 ? rows.length - 1 : 0;
      response.setHeader('Content-Range', `0-${upper}/${total}`);
      response.setHeader('Access-Control-Expose-Headers', 'Content-Range');
    }

    response.json(rows);
  });

  router.post('/data/:table', authenticate, allowSetupWithoutSubscription, async (request, response) => {
    const { table } = params(request);
    if (table === 'medication_reconciliations')
      throw new Forbidden('Use the reviewed medication reconciliation workflow');
    if (table === 'patient_instructions') throw new Forbidden('Use the reviewed instruction workflow');
    const query = request.query as RawQuery;
    const body = request.body;
    const rows = Array.isArray(body) ? body : [body];
    if (rows.length === 0) {
      response.json([]);
      return;
    }

    // Mirrors PostgREST's own upsert convention (on_conflict query param +
    // Prefer: resolution=merge-duplicates) rather than inventing a new one, so
    // the client adapter's upsert() has a real server behaviour to call
    // instead of degrading to a plain insert.
    const prefer = request.headers['prefer'];
    const isUpsert = typeof prefer === 'string' && prefer.includes('resolution=merge-duplicates');
    // Only the mail worker may attest to provider acceptance.
    if (
      table === 'appointment_reminders' &&
      (isUpsert ||
        rows.some((row) => row?.status !== 'pending' || row.sent_at != null || row.error_message != null))
    )
      throw new Forbidden('Create a pending reminder and use the reminder delivery workflow');
    if (table === 'tasks' && isUpsert) throw new Forbidden('Use the audited task workflow');
    if (
      table === 'tasks' &&
      rows.some(
        (row) =>
          row &&
          [
            'reminder_acknowledged_on',
            'reminder_snoozed_until',
            'closure_outcome',
            'closure_note',
            'completed_at',
          ].some((key) => row[key] != null),
      )
    ) {
      throw new Forbidden('Use the audited task workflow');
    }
    const onConflict = single(query['on_conflict'])
      ?.split(',')
      .map((c) => c.trim())
      .filter(Boolean);

    if (isUpsert && (!onConflict || onConflict.length === 0)) {
      throw new BadRequest('Upsert requires on_conflict');
    }

    // Enforce note limits at the trusted record-creation boundary. Metering
    // ambient preview calls would exhaust a plan during one consultation, and
    // a browser-only check would not be an entitlement at all.
    const reservation =
      table === 'patient_notes' ? await reserveUsage(request.actor.userId, 'ai_note', rows.length) : null;
    if (reservation && !reservation.allowed) {
      // The trial's notes are used up. Said as that, so the screen can offer the
      // plans instead of a monthly limit this account never had.
      const trialEnded = reservation.planKey === 'trial';
      response.status(402).json({
        ...(trialEnded
          ? accessRefusal({ reason: 'trial_ended' })
          : { error: planLimitMessage('ai_note'), code: 'plan_limit_reached' }),
        planKey: reservation.planKey,
        used: reservation.used,
        limit: reservation.limit,
      });
      return;
    }

    try {
      const inserted = await withActor(request.actor, async (tx) => {
        const out: unknown[] = [];
        for (const row of rows) {
          out.push(
            await insertOne(
              tx,
              table,
              row as Record<string, unknown>,
              request.actor,
              // exactOptionalPropertyTypes forbids assigning `undefined` to an
              // optional property outright — the key must be absent rather
              // than present-with-undefined-value, hence omitting it instead
              // of `{ onConflict: isUpsert ? onConflict : undefined }`.
              isUpsert && onConflict ? { onConflict } : {},
            ),
          );
        }
        if (reservation?.allowed) {
          const consumed = await tx.query<{ consumed: boolean }>(
            `SELECT public.consume_own_gptdoc_usage($1) AS consumed`,
            [reservation.id],
          );
          if (consumed.rows[0]?.consumed !== true) {
            throw new Error('Could not commit the GPTDoc usage reservation');
          }
        }
        return out;
      });

      response.status(201).json(inserted);
    } catch (error) {
      if (reservation?.allowed) await releaseUsage(reservation.id).catch(() => undefined);
      throw error;
    }
  });

  router.patch('/data/:table', authenticate, allowSetupWithoutSubscription, async (request, response) => {
    const { table } = params(request);
    if (table === 'appointment_reminders') throw new Forbidden('Use the reminder delivery workflow');
    if (table === 'medication_reconciliations') throw new Forbidden('Medication reconciliation history is read-only');
    if (table === 'patient_instructions') throw new Forbidden('Use the reviewed instruction workflow');
    const query = request.query as RawQuery;
    const patch = request.body as Record<string, unknown>;
    const columns = Object.keys(patch);
    if (columns.length === 0) throw new BadRequest('Empty update');
    if (table === 'tasks' && columns.some(column => [
      'status', 'due_date', 'completed_at', 'closure_outcome', 'closure_note',
      'reminder_acknowledged_on', 'reminder_snoozed_until',
    ].includes(column))) throw new Forbidden('Use the audited task workflow');
    // The update scope reads the caller's own admin row as it was before the
    // statement, so on its own it would let an owner re-point that row at
    // someone else. The database refuses this too (migration 0047).
    if (table === 'practice_members' && columns.some(column => ['id', 'practice_id', 'user_id'].includes(column))) {
      throw new Forbidden('A practice membership cannot be moved to another account or practice');
    }

    const encoded = encodeJson(table, patch, await jsonColumns());

    const p = new ParamBuilder();
    const assignments = columns
      .map((c) => `${quoteIdent(c)} = ${p.add(encoded[c])}`)
      .join(', ');

    const usingScope = scopeFor(table, 'update', 't', request.actor, p);
    const filters = filterClauses(query, 't', p);
    if (filters.length === 0) {
      // An unfiltered UPDATE would rewrite every row the caller can reach.
      // PostgREST refuses this too; it is almost always a forgotten .eq().
      throw new BadRequest('Update requires at least one filter');
    }

    // The scope is applied twice: once to choose the rows (RLS USING) and once
    // to the result (RLS WITH CHECK), so a caller cannot move a row out of
    // their own scope — reassigning physician_id, for instance.
    const checkScope = scopeFor(table, 'update', 'c', request.actor, p);

    const sql = `
      WITH affected AS (
        UPDATE public.${quoteIdent(table)} t
           SET ${assignments}
         WHERE ${[usingScope, ...filters].join(' AND ')}
        RETURNING t.*
      ), checked AS (
        SELECT * FROM affected c WHERE ${checkScope}
      )
      SELECT (SELECT count(*) FROM affected) AS affected_count,
             COALESCE((SELECT jsonb_agg(to_jsonb(checked)) FROM checked), '[]'::jsonb) AS rows`;

    const result = await withActor(request.actor, async (tx) => {
      if (table === 'practice_members') await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({sub:request.actor.userId,role:'authenticated'})]);
      const { rows } = await tx.query<{ affected_count: string; rows: unknown[] }>(sql, [
        ...p.params,
      ]);
      const row = rows[0]!;
      if (Number(row.affected_count) !== row.rows.length) {
        // Throwing rolls the transaction back, so the disallowed write is undone.
        throw new Forbidden('Update would move a row outside your permitted scope');
      }
      return row.rows;
    });

    response.json(result);
  });

  router.delete('/data/:table', authenticate, allowSetupWithoutSubscription, async (request, response) => {
    const { table } = params(request);
    if (table === 'medication_reconciliations') throw new Forbidden('Medication reconciliation history is read-only');
    if (table === 'tasks') throw new Forbidden('Withdraw the reminder to preserve its history');
    if (table === 'patient_instructions') throw new Forbidden('Use the reviewed instruction workflow');
    const query = request.query as RawQuery;
    const p = new ParamBuilder();

    const scope = scopeFor(table, 'delete', 't', request.actor, p);
    const filters = filterClauses(query, 't', p);
    if (filters.length === 0) throw new BadRequest('Delete requires at least one filter');

    const sql = `DELETE FROM public.${quoteIdent(table)} t
                  WHERE ${[scope, ...filters].join(' AND ')}
              RETURNING t.*`;

    const rows = await withActor(request.actor, async (tx) => {
      if (table === 'practice_members') await tx.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({sub:request.actor.userId,role:'authenticated'})]);
      const result = await tx.query(sql, [...p.params]);
      return result.rows;
    });

    response.json(rows);
  });

  app.use(router);
}

type Executor = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

/**
 * Inserts (or upserts), then re-evaluates the authorization scope against the
 * row as it actually landed — after defaults, triggers, and any ON CONFLICT
 * resolution. If it does not satisfy the scope, throwing rolls the whole
 * transaction back.
 *
 * Checking after the write rather than before is what makes this correct for
 * columns the caller did not supply: a row whose physician_id comes from a
 * default still has to belong to the caller. It is also what makes upsert
 * safe to allow at all — the same insert scope has to hold whether the row
 * was freshly created or an existing one was updated by the conflict clause,
 * so this can't be used to silently modify a row the caller doesn't own just
 * because they knew its conflict key.
 */
async function insertOne(
  tx: Executor,
  table: string,
  row: Record<string, unknown>,
  actor: Actor,
  options?: { onConflict?: string[] },
): Promise<unknown> {
  const columns = Object.keys(row);
  if (columns.length === 0) throw new BadRequest('Empty insert');

  // jsonb columns must be bound as JSON text: node-pg turns a JS array into a
  // Postgres array literal, which is right for `text[]` and is not JSON.
  const encoded = encodeJson(table, row, await jsonColumns());

  const p = new ParamBuilder();
  const placeholders = columns.map((c) => p.add(encoded[c]));
  const scope = scopeFor(table, 'insert', 'i', actor, p);

  let conflictClause = '';
  if (options?.onConflict?.length) {
    const conflictCols = options.onConflict.map(quoteIdent).join(', ');
    const updateAssignments = columns
      .filter((c) => !options.onConflict!.includes(c))
      .map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`);
    conflictClause =
      updateAssignments.length > 0
        ? `ON CONFLICT (${conflictCols}) DO UPDATE SET ${updateAssignments.join(', ')}`
        : `ON CONFLICT (${conflictCols}) DO NOTHING`;
  }

  const sql = `
    WITH inserted AS (
      INSERT INTO public.${quoteIdent(table)} (${columns.map(quoteIdent).join(', ')})
      VALUES (${placeholders.join(', ')})
      ${conflictClause}
      RETURNING *
    )
    SELECT to_jsonb(i) AS row FROM inserted i WHERE ${scope}`;

  const { rows } = await tx.query(sql, [...p.params]);
  if (rows.length === 0) {
    // DO NOTHING legitimately returns zero rows when the conflict key already
    // existed and no column needed updating — not every empty result is a
    // rejected write. Only insert (or DO UPDATE) can distinguish the two, and
    // DO NOTHING has no columns left to update once the conflict key is
    // excluded, so this is the one shape that can produce a true no-op.
    if (conflictClause.endsWith('DO NOTHING')) return null;
    throw new Forbidden('You are not permitted to create this record');
  }
  return rows[0].row;
}

function params(request: Request): { table: string } {
  const { table } = request.params as { table: string };
  if (!isTableExposed(table)) {
    // Same response whether the table is unknown or merely not exposed, so the
    // API does not confirm which tables exist.
    throw new Forbidden('No such resource');
  }
  return { table };
}

function filterClauses(query: RawQuery, alias: string, p: ParamBuilder): string[] {
  const clauses: string[] = [];

  for (const [key, value] of Object.entries(query)) {
    if (RESERVED.has(key) || value === undefined) continue;
    // A repeated key (?date=gte.X&date=lt.Y) arrives as an array — PostgREST's
    // own shape for a range filter, both bounds ANDed on the same column
    // rather than the later one silently overwriting the earlier one.
    for (const v of Array.isArray(value) ? value : [value]) {
      clauses.push(parseFilter(key, v, alias, p));
    }
  }

  const or = single(query['or']);
  if (or) clauses.push(parseOr(or, alias, p));
  return clauses;
}

function limitOffset(query: RawQuery, p: ParamBuilder): string {
  // Always bounded. An unpaginated SELECT over a clinical table is a slow query
  // at best and an accidental bulk export at worst.
  const requested = Number(single(query['limit']) ?? 1000);
  const limit = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), 1000) : 1000;
  let sql = ` LIMIT ${p.add(limit)}`;

  const offset = Number(single(query['offset']) ?? 0);
  if (Number.isFinite(offset) && offset > 0) sql += ` OFFSET ${p.add(Math.floor(offset))}`;
  return sql;
}

export { Forbidden };
