import { normalizeForMatch } from '@/lib/grounding';

/**
 * The facts a clinician must not miss, pulled out of the encounter.
 *
 * The grounding panel answers "is what I wrote supported?" and "what did I
 * leave out?". Both start from the note. This starts from the encounter and
 * asks a narrower question: of the things that actually change management —
 * an allergy, a dose, a laterality, a return precaution — what was said, and
 * where did each one end up?
 *
 * It is a REVIEW aid and nothing else. It writes to no table, proposes no
 * diagnosis, and cannot alter a note on its own: "add to section" produces a
 * proposal the clinician reads as a diff and applies by hand. That boundary is
 * the reason this can exist at all — extraction is documentation work, and the
 * moment it started editing the chart it would be something else.
 */

export type FactCategory =
  | 'allergy'
  | 'medication'
  | 'symptom'
  | 'measurement'
  | 'laterality'
  | 'timing'
  | 'follow-up'
  | 'safety-netting'
  | 'referral';

/** Where the fact ended up, relative to the note the clinician is reviewing. */
export type FactPlacement = 'in-note' | 'absent' | 'contradicted';

export interface CriticalFact {
  category: FactCategory;
  /** What was established, in the extractor's words. One short line. */
  summary: string;
  /** Verbatim transcript quote. Verified before display. */
  quote: string;
  placement: FactPlacement;
  /**
   * What the note says, when it contradicts the encounter. Empty otherwise.
   *
   * A contradiction the clinician cannot see both sides of is not actionable —
   * "the note disagrees" without saying how just sends them hunting.
   */
  noteText: string;
}

const CATEGORIES: FactCategory[] = [
  'allergy',
  'medication',
  'symptom',
  'measurement',
  'laterality',
  'timing',
  'follow-up',
  'safety-netting',
  'referral',
];

const PLACEMENTS: FactPlacement[] = ['in-note', 'absent', 'contradicted'];

/**
 * Ordered by how much a missed one costs, not alphabetically.
 *
 * A clinician reads the top of this list and may not read the bottom, so the
 * order is a clinical judgement: an allergy missed off a note can kill someone,
 * a referral that was agreed and not written is a follow-up that never happens,
 * and a symptom mentioned in passing is the least of the nine.
 */
const CATEGORY_RANK: Record<FactCategory, number> = {
  allergy: 0,
  medication: 1,
  'safety-netting': 2,
  'follow-up': 3,
  referral: 4,
  laterality: 5,
  measurement: 6,
  timing: 7,
  symptom: 8,
};

/** Contradicted first, then absent: both need action, one is worse. */
const PLACEMENT_RANK: Record<FactPlacement, number> = {
  contradicted: 0,
  absent: 1,
  'in-note': 2,
};

/** A response longer than this is a malfunction, not a thorough review. */
const MAX_FACTS = 40;

export function normalizeFacts(raw: unknown): CriticalFact[] {
  const source = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { facts?: unknown })?.facts)
      ? (raw as { facts: unknown[] }).facts
      : [];

  const out: CriticalFact[] = [];
  for (const entry of source) {
    if (!entry || typeof entry !== 'object') continue;
    const f = entry as Record<string, unknown>;
    const summary = typeof f.summary === 'string' ? f.summary.trim() : '';
    const quote = typeof f.quote === 'string' ? f.quote.trim() : '';
    // Both required. A fact with no quote cannot be checked against the
    // transcript, and an unverifiable claim that an allergy was discussed is
    // the single most damaging thing this could assert.
    if (!summary || !quote) continue;

    const category = CATEGORIES.includes(f.category as FactCategory)
      ? (f.category as FactCategory)
      : 'symptom';
    const placement = PLACEMENTS.includes(f.placement as FactPlacement)
      ? (f.placement as FactPlacement)
      : 'absent';
    const noteText = typeof f.noteText === 'string' ? f.noteText.trim() : '';

    out.push({ category, summary, quote, placement, noteText });
    if (out.length >= MAX_FACTS) break;
  }

  return out.sort(
    (a, b) =>
      PLACEMENT_RANK[a.placement] - PLACEMENT_RANK[b.placement] ||
      CATEGORY_RANK[a.category] - CATEGORY_RANK[b.category],
  );
}

/**
 * Drops any fact whose quote is not in the transcript.
 *
 * The same guard the grounding claims and omissions get, using the same
 * matcher. A fabricated quote here would send a clinician looking through a
 * transcript for an allergy nobody mentioned.
 */
export function checkFacts(facts: CriticalFact[], transcript: string): CriticalFact[] {
  const haystack = normalizeForMatch(transcript);
  return facts.filter((f) => {
    const needle = normalizeForMatch(f.quote);
    return needle.length > 0 && haystack.includes(needle);
  });
}

export interface ProposedEdit {
  /** The section heading the text is proposed for. */
  heading: string;
  /** The note as it stands. */
  before: string;
  /** The note with the fact appended to that section. */
  after: string;
}

/**
 * Builds the edit "add to section" would make, WITHOUT making it.
 *
 * Returning a proposal rather than applying one is the whole safety property:
 * the clinician sees both texts, and the note only changes if they say so. A
 * function that wrote the note and showed a diff afterwards would be a
 * different feature wearing the same label.
 *
 * Returns null when the heading is not in the note, rather than inventing the
 * section — appending a heading the template never asked for would silently
 * change the note's shape.
 */
export function proposeAddToSection(note: string, heading: string, text: string): ProposedEdit | null {
  const lines = note.split('\n');
  const index = lines.findIndex((line) => normalizeForMatch(line) === normalizeForMatch(heading));
  if (index === -1) return null;

  // Insert at the end of the section: just before the next heading, or at the
  // end of the note. Appending directly under the heading would put the new
  // line above content the clinician already wrote there.
  let end = lines.length;
  for (let i = index + 1; i < lines.length; i++) {
    const candidate = lines[i].trim();
    if (candidate && !candidate.startsWith('-') && candidate.endsWith(':')) {
      end = i;
      break;
    }
  }
  while (end > index + 1 && lines[end - 1].trim() === '') end -= 1;

  const after = [...lines.slice(0, end), text, ...lines.slice(end)].join('\n');
  return { heading, before: note, after };
}
