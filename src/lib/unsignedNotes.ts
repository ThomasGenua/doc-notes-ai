/** Notes still unsigned this long after creation are flagged on the dashboard. */
export const UNSIGNED_REMINDER_HOURS = 24;
export const UNSIGNED_NOTE_STATUSES = ['draft', 'transcript_pending', 'soap_pending'] as const;

export function unsignedCutoff(now: Date, hours = UNSIGNED_REMINDER_HOURS): Date {
  return new Date(now.getTime() - hours * 3_600_000);
}

export function isOverdueUnsigned(note: { status: string; created_at: string }, now: Date): boolean {
  if (!(UNSIGNED_NOTE_STATUSES as readonly string[]).includes(note.status)) return false;
  const created = new Date(note.created_at).getTime();
  if (Number.isNaN(created)) return false;
  return created <= unsignedCutoff(now).getTime();
}

/** Whole hours (or days past 48h) for display, never negative. */
export function unsignedAge(createdAt: string, now: Date): { unit: 'hours' | 'days'; value: number } {
  const hours = Math.max(0, Math.floor((now.getTime() - new Date(createdAt).getTime()) / 3_600_000));
  return hours >= 48 ? { unit: 'days', value: Math.floor(hours / 24) } : { unit: 'hours', value: hours };
}
