/**
 * Which of today's visits the chart should open in the scribe.
 *
 * The earliest visit that is still ahead of a signed note wins. A patient
 * who is already checked in, or in a room, is marked with the clinician when
 * the scribe opens. A finished or missed visit is left alone.
 */
export interface BookedVisit {
  id: string;
  status: string;
  scheduledAt: string;
}

export function visitToDocument(
  rows: readonly BookedVisit[],
): { appointmentId: string; markWithProvider: boolean } | null {
  const next = rows
    .filter((row) => row.status !== 'cancelled' && row.status !== 'completed' && row.status !== 'no-show')
    .slice()
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))[0];
  if (!next) return null;
  return {
    appointmentId: next.id,
    markWithProvider: next.status === 'checked-in' || next.status === 'in-room',
  };
}
