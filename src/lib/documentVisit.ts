/**
 * Which of today's visits the chart should open in the scribe.
 *
 * The earliest visit that is still ahead of a signed note wins. The caller
 * walks that status to with-provider when the schedule allows it. A finished
 * or missed visit is left alone.
 */
export interface BookedVisit {
  id: string;
  status: string;
  scheduledAt: string;
}

export function visitToDocument(
  rows: readonly BookedVisit[],
): { appointmentId: string; status: string } | null {
  const next = rows
    .filter((row) => row.status !== 'cancelled' && row.status !== 'completed' && row.status !== 'no-show')
    .slice()
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))[0];
  if (!next) return null;
  return { appointmentId: next.id, status: next.status };
}
