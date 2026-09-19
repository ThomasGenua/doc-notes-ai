export interface ReviewSummary {
  editedSections: number;
  formatChange: 'bullets' | 'prose' | null;
  lengthChange: 'shorter' | 'longer' | null;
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
