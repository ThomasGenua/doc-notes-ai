import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  abnormalReadingFilter,
  assessVital,
  assessVitals,
  CRITICAL_RANGES,
  outOfRangeComparisons,
  readingFromRow,
  VITAL_COLUMNS,
  VITAL_KEYS,
  WARNING_RANGES,
  type VitalKey,
} from './vitalThresholds';
import { validateVitals, type VitalValues } from './vitalsValidation';

/**
 * The comparisons in a CHECK constraint's text, per column. Works on the
 * migration's SQL and on pg_get_constraintdef's normalised form alike: both
 * spell each limit as `column <op> number`.
 */
function comparisonsIn(sql: string): Set<string> {
  const columns = Object.values(VITAL_COLUMNS).join('|');
  const found = new Set<string>();
  for (const m of sql.matchAll(new RegExp(`\\b(${columns})\\s*(>=|<=|>|<)\\s*\\(?(\\d+(?:\\.\\d+)?)`, 'g'))) {
    found.add(`${m[1]} ${m[2]} ${Number(m[3])}`);
  }
  return found;
}

const ours = () => new Set(outOfRangeComparisons(CRITICAL_RANGES).map(([c, o, v]) => `${c} ${o} ${v}`));

describe('critical ranges are the database’s', () => {
  it('match the CHECK constraint in the migration that created it', () => {
    const migration = fileURLToPath(
      new URL('../../database/migrations/20260824141000_clinic-day-safety.sql', import.meta.url),
    );
    const sql = readFileSync(migration, 'utf8');
    const start = sql.indexOf('vitals_critical_warning_acknowledged_check');
    expect(start, 'the constraint moved: update this test to find it').toBeGreaterThan(-1);
    const definition = sql.slice(start, sql.indexOf(';', start));
    expect(comparisonsIn(definition)).toEqual(ours());
  });

  // A live connect plus two queries does not fit vitest's default 5 s once the
  // whole suite is competing for the machine, and it failed there before it ever
  // failed on a threshold. The connect is bounded so an unreachable database
  // still fails rather than hanging, and the case gets a budget of its own.
  it('match the CHECK constraint in a migrated database, when one is available', async () => {
    const url = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
    if (!url) return; // reported by the migration test above; this one needs a live database
    // The server's driver, loaded by path: the root package does not depend on pg.
    type Db = { Client: new (config: { connectionString: string; connectionTimeoutMillis?: number }) => { connect(): Promise<void>; end(): Promise<void>; query<T>(sql: string): Promise<{ rows: T[] }> } };
    let pg: (Db & { default?: Db }) | null = null;
    try {
      pg = (await import(/* @vite-ignore */ fileURLToPath(new URL('../../server/node_modules/pg/lib/index.js', import.meta.url)))) as Db & { default?: Db };
    } catch {
      return;
    }
    const Client = (pg.default ?? pg).Client;
    const client = new Client({ connectionString: url, connectionTimeoutMillis: 10_000 });
    await client.connect();
    try {
      // A database that has not been migrated has nothing to compare against.
      const migrated = await client.query<{ t: string | null }>(`SELECT to_regclass('public.vitals')::text AS t`);
      if (!migrated.rows[0]?.t) return;
      const { rows } = await client.query<{ def: string }>(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'vitals_critical_warning_acknowledged_check'`,
      );
      expect(rows).toHaveLength(1);
      expect(comparisonsIn(rows[0]!.def)).toEqual(ours());
    } finally {
      await client.end();
    }
  }, 30_000);
});

describe('assessing a value', () => {
  const at = (key: VitalKey, value: number) => assessVital(key, value)?.severity ?? 'normal';

  it('treats the critical limits exactly as the database does, edges included', () => {
    // systolic: >= 180 or < 80
    expect(at('systolic', 180)).toBe('critical');
    expect(at('systolic', 179)).toBe('warning');
    expect(at('systolic', 80)).toBe('warning');
    expect(at('systolic', 79)).toBe('critical');
    // diastolic: >= 120 or < 40
    expect(at('diastolic', 120)).toBe('critical');
    expect(at('diastolic', 119)).toBe('warning');
    expect(at('diastolic', 40)).toBe('warning');
    expect(at('diastolic', 39)).toBe('critical');
    // heart rate: < 40 or > 150
    expect(at('heartRate', 150)).toBe('warning');
    expect(at('heartRate', 151)).toBe('critical');
    expect(at('heartRate', 40)).toBe('warning');
    expect(at('heartRate', 39)).toBe('critical');
    // temperature: < 35 or >= 40
    expect(at('temperature', 40)).toBe('critical');
    expect(at('temperature', 39.9)).toBe('warning');
    expect(at('temperature', 35)).toBe('warning');
    expect(at('temperature', 34.9)).toBe('critical');
    // SpO2: < 90
    expect(at('oxygenSaturation', 90)).toBe('warning');
    expect(at('oxygenSaturation', 89)).toBe('critical');
    // respiratory rate: < 8 or > 30
    expect(at('respiratoryRate', 30)).toBe('warning');
    expect(at('respiratoryRate', 31)).toBe('critical');
    expect(at('respiratoryRate', 8)).toBe('warning');
    expect(at('respiratoryRate', 7)).toBe('critical');
  });

  it('flags the warning ranges on both sides', () => {
    const cases: Array<[VitalKey, number, number]> = [
      // key, [a normal value], [an abnormal one at the near edge]
      ['systolic', 139, 140],
      ['systolic', 90, 89],
      ['diastolic', 89, 90],
      ['diastolic', 60, 59],
      ['heartRate', 100, 101],
      ['heartRate', 60, 59],
      ['temperature', 37.9, 38],
      ['temperature', 36, 35.9],
      ['oxygenSaturation', 95, 94],
      ['respiratoryRate', 20, 21],
      ['respiratoryRate', 12, 11],
    ];
    for (const [key, normal, abnormal] of cases) {
      expect(at(key, normal), `${key} ${normal}`).toBe('normal');
      expect(at(key, abnormal), `${key} ${abnormal}`).not.toBe('normal');
    }
  });

  it('says which way a value is out', () => {
    expect(assessVital('heartRate', 55)?.direction).toBe('low');
    expect(assessVital('heartRate', 130)?.direction).toBe('high');
  });

  it('has nothing to say about a missing or non-numeric value', () => {
    expect(assessVital('systolic', null)).toBeNull();
    expect(assessVital('systolic', undefined)).toBeNull();
    expect(assessVital('systolic', Number.NaN)).toBeNull();
  });

  it('every critical range sits inside its warning range', () => {
    // A critical value is also outside the warning range, so a filter built
    // from the warning ranges finds every critical reading.
    for (const key of VITAL_KEYS) {
      const c = CRITICAL_RANGES[key];
      const w = WARNING_RANGES[key];
      if (c.low) expect(w.low && w.low.value >= c.low.value).toBe(true);
      if (c.high) expect(w.high && w.high.value <= c.high.value).toBe(true);
    }
  });
});

describe('assessing a reading', () => {
  it('is critical when any one value is, and lists the critical values first', () => {
    const result = assessVitals({ systolic: 150, diastolic: 95, heartRate: 32, oxygenSaturation: 97 });
    expect(result.severity).toBe('critical');
    expect(result.concerns.map((c) => [c.key, c.severity])).toEqual([
      ['heartRate', 'critical'],
      ['systolic', 'warning'],
      ['diastolic', 'warning'],
    ]);
  });

  it('is normal for an ordinary set', () => {
    expect(assessVitals({ systolic: 122, diastolic: 78, heartRate: 70, temperature: 36.8, oxygenSaturation: 98, respiratoryRate: 16 })).toEqual({
      severity: 'normal',
      concerns: [],
    });
  });

  it('reads a table row, where temperature arrives as a string', () => {
    expect(readingFromRow({ temperature: '39.5', heart_rate: 72 })).toMatchObject({ temperature: 39.5, heartRate: 72, systolic: null });
  });
});

describe('the candidate-reading filter', () => {
  it('is built from the same ranges, so it cannot miss a reading the list would flag', () => {
    const filter = abnormalReadingFilter();
    for (const [column, , value] of outOfRangeComparisons(WARNING_RANGES)) {
      expect(filter).toContain(`${column}.`);
      expect(filter).toContain(`.${value}`);
    }
    expect(filter).toContain('blood_pressure_systolic.gte.140');
    expect(filter).toContain('blood_pressure_systolic.lt.90');
    expect(filter).toContain('oxygen_saturation.lt.95');
    expect(filter).toContain('respiratory_rate.gt.20');
    expect(filter).toContain('temperature.gte.38');
  });
});

describe('the entry form’s critical-range warning', () => {
  const empty: VitalValues = {
    bloodPressureSystolic: null, bloodPressureDiastolic: null, heartRate: null, temperature: null,
    weight: null, height: null, oxygenSaturation: null, respiratoryRate: null,
  };

  it('asks for acknowledgement for exactly the readings the database requires it for', () => {
    // Walk every integer either side of every critical edge.
    for (const key of VITAL_KEYS) {
      const values: Record<VitalKey, keyof VitalValues> = {
        systolic: 'bloodPressureSystolic', diastolic: 'bloodPressureDiastolic', heartRate: 'heartRate',
        temperature: 'temperature', oxygenSaturation: 'oxygenSaturation', respiratoryRate: 'respiratoryRate',
      };
      for (let value = 30; value <= 260; value += 1) {
        // The other half of a blood pressure, at an ordinary value, so only `key` can warn.
        const other = key === 'systolic' ? { bloodPressureDiastolic: 70 } : key === 'diastolic' ? { bloodPressureSystolic: 120 } : {};
        const warned = validateVitals({ ...empty, ...other, [values[key]]: value }).warnings.length > 0;
        const critical = assessVital(key, value)?.severity === 'critical';
        expect(warned, `${key} ${value}`).toBe(critical);
      }
    }
  });
});
