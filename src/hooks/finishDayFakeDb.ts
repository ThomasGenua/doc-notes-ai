/**
 * An in-memory stand-in for the data API, for the finish-my-day tests.
 *
 * It honours the filters the screen actually sends — eq, neq, in, is, lt, lte,
 * gt, gte, order, limit, select — because what these tests protect is WHICH
 * rows the screen asks for. A stand-in that returned the same rows whatever
 * the question could not tell "reads only unfinished work" from "reads
 * everything and hopes", which is the difference the first version of the
 * screen got wrong.
 *
 * Every query is logged with its filters and limit, so a test can assert on
 * the shape of the questions as well as the answers.
 */

export type Row = Record<string, unknown>;

export type Op = 'eq' | 'neq' | 'in' | 'is' | 'lt' | 'lte' | 'gt' | 'gte';

export interface LoggedQuery {
  table: string;
  select: string | null;
  filters: Array<[Op, string, unknown]>;
  limit: number | null;
}

export interface LoggedUpdate {
  table: string;
  values: Row;
  filters: Array<[Op, string, unknown]>;
  matched: number;
}

/** What the data API sends when a request names no limit. */
const API_DEFAULT_LIMIT = 1000;

function matches(row: Row, [op, column, value]: [Op, string, unknown]): boolean {
  const cell = row[column];
  switch (op) {
    case 'eq':
      return cell === value;
    case 'neq':
      // SQL: a NULL is neither equal nor unequal.
      return cell !== null && cell !== undefined && cell !== value;
    case 'in':
      return Array.isArray(value) && value.includes(cell);
    case 'is':
      return value === null ? cell === null || cell === undefined : cell === value;
    default: {
      if (cell === null || cell === undefined) return false;
      const a = cell as string | number;
      const b = value as string | number;
      if (op === 'lt') return a < b;
      if (op === 'lte') return a <= b;
      if (op === 'gt') return a > b;
      return a >= b;
    }
  }
}

export function createFakeDb() {
  const tables: Record<string, Row[]> = {};
  const queries: LoggedQuery[] = [];
  const updates: LoggedUpdate[] = [];
  /** Tables whose reads fail. */
  const failingReads = new Set<string>();
  const failingWrites = new Set<string>();
  /** Reads that fail only for some questions about a table. */
  const failingWhere: Array<{ table: string; test: (query: LoggedQuery) => boolean }> = [];
  let gate: { table: string; promise: Promise<void> } | null = null;
  /** Reads currently waiting on a held table. */
  let waiting = 0;

  function from(table: string) {
    const logged: LoggedQuery = { table, select: null, filters: [], limit: null };
    let order: { column: string; ascending: boolean } | null = null;
    let pending: Row | null = null;

    const filter = (op: Op) => (column: string, value: unknown) => {
      logged.filters.push([op, column, value]);
      return chain;
    };

    async function run(): Promise<{ data: Row[] | null; error: { message: string } | null }> {
      // The answer is worked out when the question is asked and delivered when
      // the hold is lifted, so a held read arrives stale — as a slow one does.
      const held = gate && gate.table === table ? gate : null;
      let rows = (tables[table] ?? []).filter((row) => logged.filters.every((f) => matches(row, f)));
      if (held) {
        waiting += 1;
        await held.promise;
        waiting -= 1;
      }

      if (pending) {
        if (failingWrites.has(table)) return { data: null, error: { message: 'boom' } };
        for (const row of rows) Object.assign(row, pending);
        updates.push({ table, values: pending, filters: logged.filters, matched: rows.length });
        return { data: null, error: null };
      }

      queries.push(logged);
      if (failingReads.has(table) || failingWhere.some((f) => f.table === table && f.test(logged))) {
        return { data: null, error: { message: 'boom' } };
      }

      if (order) {
        const { column, ascending } = order;
        rows = [...rows].sort((a, b) => {
          const x = a[column] as string | number;
          const y = b[column] as string | number;
          return (x < y ? -1 : x > y ? 1 : 0) * (ascending ? 1 : -1);
        });
      }
      rows = rows.slice(0, logged.limit ?? API_DEFAULT_LIMIT);

      const columns = logged.select && logged.select.trim() !== '*' ? logged.select.split(',').map((c) => c.trim()) : null;
      const data = columns
        ? rows.map((row) => Object.fromEntries(columns.filter((c) => c in row).map((c) => [c, row[c]])))
        : rows.map((row) => ({ ...row }));
      return { data, error: null };
    }

    const chain: Record<string, unknown> = {
      select: (columns?: string) => {
        logged.select = columns ?? null;
        return chain;
      },
      eq: filter('eq'),
      neq: filter('neq'),
      in: filter('in'),
      is: filter('is'),
      lt: filter('lt'),
      lte: filter('lte'),
      gt: filter('gt'),
      gte: filter('gte'),
      order: (column: string, options?: { ascending?: boolean }) => {
        order = { column, ascending: options?.ascending ?? true };
        return chain;
      },
      limit: (n: number) => {
        logged.limit = n;
        return chain;
      },
      update: (values: Row) => {
        pending = values;
        return chain;
      },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => run().then(resolve, reject),
    };
    return chain;
  }

  return {
    tables,
    queries,
    updates,
    failingReads,
    failingWrites,
    from,
    failingWhere,
    /**
     * Holds every read of a table asked from now on, until `release()`. Reads
     * asked after `stopHolding()` are not held.
     */
    hold(table: string) {
      let release!: () => void;
      const promise = new Promise<void>((resolve) => {
        release = resolve;
      });
      gate = { table, promise };
      return { release };
    },
    stopHolding() {
      gate = null;
    },
    /** How many reads are waiting on a hold. */
    get waiting() {
      return waiting;
    },
    reset() {
      for (const key of Object.keys(tables)) delete tables[key];
      queries.length = 0;
      updates.length = 0;
      failingReads.clear();
      failingWrites.clear();
      failingWhere.length = 0;
      gate = null;
      waiting = 0;
    },
    /** The queries sent to one table. */
    to(table: string) {
      return queries.filter((q) => q.table === table);
    },
  };
}

export type FakeDb = ReturnType<typeof createFakeDb>;
