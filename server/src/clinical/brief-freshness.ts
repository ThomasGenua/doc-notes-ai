/**
 * Deciding whether a cached brief still describes the chart.
 *
 * The brief this replaces was cached on the appointment and returned forever.
 * Results arrived, prescriptions changed, notes were signed, and the same
 * paragraph came back labelled as the current picture — which is worse than no
 * brief, because a clinician who has read one stops looking.
 *
 * A fingerprint is the set of rows the brief was built from, each with its
 * version. Comparing sets rather than timestamps is the point: a maximum
 * `updated_at` cannot see a record that was DELETED, and a removed result is
 * exactly as much of a change as a new one.
 */

export interface SourceFingerprintEntry {
  id: string;
  type: string;
  /** Row version where the table has one; null where it does not. */
  version: number | null;
  /** When the row was last known to change. Part of the identity, not a clock. */
  recordedAt: string;
  contentHash?: string;
}

export type StalenessReason = 'added' | 'changed' | 'removed';

export interface Staleness {
  stale: boolean;
  /** What moved, for the sentence shown to the clinician. */
  reasons: StalenessReason[];
  addedCount: number;
  changedCount: number;
  removedCount: number;
}

function key(entry: SourceFingerprintEntry): string {
  return `${entry.type}:${entry.id}`;
}

function identity(entry: SourceFingerprintEntry): string {
  return `${entry.version ?? ''}|${entry.recordedAt}|${entry.contentHash??''}`;
}

/**
 * Compares what the brief was built from against what the chart holds now.
 *
 * An empty stored fingerprint is always stale. That is what makes briefs
 * written before this existed regenerate rather than being trusted — they
 * cannot be shown to be current, and "cannot be shown to be current" is the
 * same as out of date for something a clinician reads instead of the chart.
 */
export function compareFingerprints(
  stored: readonly SourceFingerprintEntry[],
  current: readonly SourceFingerprintEntry[],
): Staleness {
  if (stored.length === 0) {
    return {
      stale: true,
      reasons: current.length > 0 ? ['added'] : ['changed'],
      addedCount: current.length,
      changedCount: 0,
      removedCount: 0,
    };
  }

  const before = new Map(stored.map((e) => [key(e), e]));
  const after = new Map(current.map((e) => [key(e), e]));

  let added = 0;
  let changed = 0;
  let removed = 0;

  for (const [k, entry] of after) {
    const previous = before.get(k);
    if (!previous) added += 1;
    else if (identity(previous) !== identity(entry)) changed += 1;
  }
  for (const k of before.keys()) {
    // The case a timestamp check cannot see.
    if (!after.has(k)) removed += 1;
  }

  const reasons: StalenessReason[] = [];
  if (added) reasons.push('added');
  if (changed) reasons.push('changed');
  if (removed) reasons.push('removed');

  return {
    stale: reasons.length > 0,
    reasons,
    addedCount: added,
    changedCount: changed,
    removedCount: removed,
  };
}

/** The sentence shown above an out-of-date brief. */
export function describeStaleness(staleness: Staleness): string {
  if (!staleness.stale) return '';
  const parts: string[] = [];
  if (staleness.addedCount) parts.push(`${staleness.addedCount} new record${staleness.addedCount === 1 ? '' : 's'}`);
  if (staleness.changedCount) parts.push(`${staleness.changedCount} changed`);
  if (staleness.removedCount) parts.push(`${staleness.removedCount} removed`);
  if (parts.length === 0) {
    return 'This brief was written before the current records and cannot be shown to be up to date.';
  }
  return `The chart has moved since this was written: ${parts.join(', ')}.`;
}

/**
 * Whether a cached brief may be served for this appointment at all.
 *
 * Separate from staleness, and checked first, because the failure is different
 * in kind. A stale brief is out of date about the right patient. A brief whose
 * patient does not match the appointment is about somebody else, and there is
 * no label that makes that acceptable — it is discarded, not shown with a
 * warning.
 *
 * This is the reassignment case: the cache is keyed on the appointment, and an
 * appointment moved to another patient would otherwise serve the first
 * patient's chart summary under the second patient's name.
 */
export function cacheIsForPatient(
  cached: { patient_id: string | null } | null,
  appointmentPatientId: string,
): boolean {
  if (!cached) return false;
  return cached.patient_id === appointmentPatientId;
}
