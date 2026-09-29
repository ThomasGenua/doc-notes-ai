export interface ReviewSummary {
  editedSections: number;
  formatChange: 'bullets' | 'prose' | null;
  lengthChange: 'shorter' | 'longer' | null;
}

/**
 * English section names by `summarizeReview`'s bitmask bit — for the UI to
 * translate at render time (`ui('Subjective')`, etc.), not for this module to
 * decide the interface language. Named by WHAT CHANGED, never framed as an
 * error: an edit is not necessarily a correction.
 */
export const REVIEW_SECTION_LABELS: Record<number, string> = {
  1: 'Subjective',
  2: 'Objective',
  4: 'Assessment',
  8: 'Plan',
  16: 'Other',
};

export function editedSectionNames(editedSections: number): string[] {
  return Object.entries(REVIEW_SECTION_LABELS)
    .filter(([bit]) => (editedSections & Number(bit)) > 0)
    .map(([, name]) => name);
}

function sections(text: string): Map<number, string> {
  const result = new Map<number, string>();
  let key = 16;
  for (const line of text.split('\n')) {
    const match = line.trim().match(/^(?:#{1,4}\s*)?(?:\*\*)?(Subjective|Objective|Assessment|Plan)(?:\*\*)?:?\s*$/i);
    if (match) key = 1 << ['subjective','objective','assessment','plan'].indexOf(match[1].toLowerCase());
    else result.set(key, `${result.get(key) ?? ''}\n${line}`.trim());
  }
  return result;
}

function bulletShare(text: string): number {
  const lines = text.split('\n').map(line => line.trim()).filter(line => line.length > 12);
  if (lines.length < 3) return 0.5; // Too little evidence for a style suggestion.
  return lines.filter(line => /^(?:[-*•]|\d+[.)])\s/.test(line)).length / lines.length;
}

/** Text stays in memory; returned values cannot contain a clinical passage. */
export function summarizeReview(draft: string, final: string): ReviewSummary {
  const before = sections(draft), after = sections(final);
  let editedSections = 0;
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    if ((before.get(key) ?? '') !== (after.get(key) ?? '')) editedSections |= key;
  }
  const oldBullets = bulletShare(draft), newBullets = bulletShare(final);
  const enoughText = draft.trim().length >= 100 && final.trim().length >= 100;
  return {
    editedSections,
    formatChange: enoughText && oldBullets < 0.25 && newBullets > 0.75 ? 'bullets'
      : enoughText && oldBullets > 0.75 && newBullets < 0.25 ? 'prose' : null,
    lengthChange: !enoughText ? null : final.length < draft.length * 0.75 ? 'shorter'
      : final.length > draft.length * 1.35 ? 'longer' : null,
  };
}

/** Counts only a visible, engaged visit. No local storage or clinical content. */
export class ActiveReviewClock {
  private total = 0;
  private at: number | null = null;
  private activeUntil = 0;
  activity(now: number) {
    this.flush(now); this.at = now; this.activeUntil = now + 30_000;
  }
  private flush(now: number) {
    if (this.at !== null) this.total += Math.max(0, Math.min(now, this.activeUntil) - this.at);
    this.at = now;
  }
  pause(now: number) { this.flush(now); this.at = null; this.activeUntil = 0; }
  read(now: number) { this.flush(now); return Math.min(2_147_483_647, Math.round(this.total)); }
}

/**
 * One review session's wall-clock span and its own idle-excluded active time
 * (server/migrations/0016_note_review_sessions.sql). `deviceId` groups
 * sessions from the same browser; `null` means it could not be read (private
 * mode, storage blocked) and the session is treated as its own device.
 */
export interface ReviewSessionSpan {
  deviceId: string | null;
  openedAt: number;
  effectiveEnd: number;
  activeMs: number;
}

/**
 * Merges cross-visit, cross-device review sessions into one deduplicated
 * active-time total, for `note_approved`'s `duration_ms`.
 *
 * THE SESSIONS' OWN INTERVALS, not a per-device hull. Sessions are first joined
 * into clusters wherever their own wall-clock intervals overlap or touch; each
 * cluster is then counted once and the clusters are added up. Sessions that
 * never overlap anything — a Monday visit, a Tuesday visit, an hour on the
 * laptop between them — are separate clusters and simply add. (An earlier
 * version wrapped each DEVICE's sessions in one first-to-last span before
 * merging, so 8 + 8 minutes on one workstation across two days swallowed the 15
 * minutes on a laptop in between: it reported 16, not 31.)
 *
 * Inside a cluster there are two levels, because they are safe for different
 * reasons:
 *
 *   SAME DEVICE — summed outright. `ActiveReviewClock.activity()` only
 *   accrues while `document.hasFocus()` is true, and only one tab or window of
 *   one browser can hold OS focus at an instant. Two sessions sharing a
 *   `deviceId` therefore cannot have overlapping REAL active windows, no
 *   matter how their wall-clock spans overlap — summing them cannot double
 *   count. (An earlier version used `max()` at this level instead of `sum()`,
 *   on the theory that the larger session's claim was a safe upper bound. It
 *   was not: a low-activity session that merely spans the gap between two
 *   genuinely disjoint high-activity sessions — a second monitor's tab, left
 *   open and unfocused the whole visit — silently erased the smaller session's
 *   real minutes. See the "bridging" test.)
 *
 *   ACROSS DEVICES — conservatively bounded, never summed. Two different
 *   physical machines carry no such single-focus guarantee; a clinician
 *   could, in principle, have both genuinely active at once. So devices'
 *   totals within one cluster contribute `min(max(the devices' own totals),
 *   the cluster's wall span)` — an upper bound on any one device's claim, not a
 *   sum across them. Overlaps are counted once; the price is that a cluster of
 *   genuinely simultaneous work on two machines is not added together.
 *
 * Each session's own total is first clamped to that session's own wall-clock
 * span (`min(activeMs, end - open)`), a data-quality guard against a
 * clock-drift bug reporting more active time than a session could physically
 * have spanned — not an anti-tamper measure. `active_ms` is self-reported by
 * the client and this function does not try to make it tamper-proof; see
 * docs/review-effort.md.
 */
export function mergeReviewSessions(
  sessions: readonly ReviewSessionSpan[],
): { totalActiveMs: number; sessionCount: number } {
  if (sessions.length === 0) return { totalActiveMs: 0, sessionCount: 0 };

  // A session with no readable device id is its own device and never groups
  // with anything else.
  let solo = 0;
  const own = sessions
    .map((s) => ({
      device: s.deviceId ?? `__solo_${solo++}`,
      openedAt: s.openedAt,
      effectiveEnd: Math.max(s.openedAt, s.effectiveEnd),
      activeMs: Math.min(Math.max(0, s.activeMs), Math.max(0, s.effectiveEnd - s.openedAt)),
    }))
    .sort((a, b) => a.openedAt - b.openedAt || a.effectiveEnd - b.effectiveEnd);

  // Clusters of sessions whose OWN intervals overlap or touch, chained.
  const clusters: Array<{ start: number; end: number; byDevice: Map<string, number> }> = [];
  for (const s of own) {
    const last = clusters.at(-1);
    if (last && s.openedAt <= last.end) {
      last.end = Math.max(last.end, s.effectiveEnd);
      last.byDevice.set(s.device, (last.byDevice.get(s.device) ?? 0) + s.activeMs);
    } else {
      clusters.push({ start: s.openedAt, end: s.effectiveEnd, byDevice: new Map([[s.device, s.activeMs]]) });
    }
  }

  let total = 0;
  for (const cluster of clusters) {
    total += Math.min(Math.max(...cluster.byDevice.values()), cluster.end - cluster.start);
  }

  return { totalActiveMs: Math.min(2_147_483_647, Math.round(total)), sessionCount: sessions.length };
}

export interface StyleObservation { note_id: string | null; format_change: string | null; length_change: string | null }
export function repeatedStyleSuggestions(observations: readonly StyleObservation[]) {
  const seen = new Set<string>();
  const counts = { bullets: 0, prose: 0, shorter: 0, longer: 0 };
  for (const row of observations) {
    if (!row.note_id || seen.has(row.note_id)) continue;
    seen.add(row.note_id);
    if (row.format_change === 'bullets' || row.format_change === 'prose') counts[row.format_change]++;
    if (row.length_change === 'shorter' || row.length_change === 'longer') counts[row.length_change]++;
  }
  return Object.entries(counts).filter(([, count]) => count >= 3)
    .map(([kind, count]) => ({ kind: kind as keyof typeof counts, count }));
}
