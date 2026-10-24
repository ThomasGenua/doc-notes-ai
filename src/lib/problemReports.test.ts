import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

const inserted: Array<{ table: string; row: Record<string, unknown> }> = [];
let insertError: { message: string } | null = null;
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        inserted.push({ table, row });
        return { error: insertError };
      },
    }),
  },
}));

const { PROBLEM_KINDS, reportProblem } = await import('./problemReports');

beforeEach(() => {
  inserted.length = 0;
  insertError = null;
});

describe('reportProblem', () => {
  it('writes one PHI-free metric event: a kind, the screen, and the ids it concerns', async () => {
    const result = await reportProblem('phys-1', { kind: 'draft_missed', screen: 'note', noteId: 'note-1' });
    expect(result).toEqual({ error: null });
    expect(inserted).toEqual([{
      table: 'pilot_metric_events',
      row: {
        physician_id: 'phys-1',
        event: 'problem_reported',
        problem_kind: 'draft_missed',
        problem_screen: 'note',
        note_id: 'note-1',
        session_id: null,
      },
    }]);
    // Nothing else travels: every value is an enum or an id.
    for (const value of Object.values(inserted[0]!.row)) {
      expect(value === null || /^[a-z_]+$|^phys-1$|^note-1$/.test(String(value))).toBe(true);
    }
  });

  it('says so when the report was not recorded', async () => {
    insertError = { message: 'permission denied for table pilot_metric_events' };
    expect(await reportProblem('phys-1', { kind: 'too_slow', screen: 'scribe' })).toEqual({
      error: 'permission denied for table pilot_metric_events',
    });
  });

  it('offers exactly the kinds the database accepts', () => {
    const sql = readFileSync('server/migrations/0030_problem_reports.sql', 'utf8');
    const block = sql.slice(sql.indexOf('problem_kind text CHECK'), sql.indexOf('ADD COLUMN problem_screen'));
    const accepted = [...block.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
    expect([...PROBLEM_KINDS].sort()).toEqual(accepted);
  });
});
