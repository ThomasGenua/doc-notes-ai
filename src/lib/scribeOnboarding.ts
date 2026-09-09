/** Setup is account state. The fictional rehearsal is deliberately NOT part of it. */
export interface ScribeSetup {
  version: 1;
  status: 'completed' | 'skipped';
  practiceId: string | null;
  clinicTimeZone: string | null;
}

export function readScribeSetup(completed: unknown): ScribeSetup | null {
  if (!completed || typeof completed !== 'object') return null;
  const value = (completed as Record<string, unknown>).scribe_v1;
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (row.version !== 1 || !['completed', 'skipped'].includes(String(row.status))) return null;
  return {
    version: 1,
    status: row.status as ScribeSetup['status'],
    practiceId: typeof row.practiceId === 'string' ? row.practiceId : null,
    clinicTimeZone: typeof row.clinicTimeZone === 'string' ? row.clinicTimeZone : null,
  };
}
