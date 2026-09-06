import type { ClaimSection, GroundedClaim, NoteOmission, OmissionCategory } from '@/lib/grounding';
import {
  findOccurrences,
  locateQuote,
  type QuoteRange,
  type ReviewSource,
  type SourceMatch,
} from '@/lib/sourceLocator';

/**
 * One list of things to look at, each tied to where it came from.
 *
 * The grounding check returns two shapes — claims that run note-to-source, and
 * omissions that run source-to-note. They are opposite directions and the same
 * job for the clinician: here is something to check, here is what it rests on,
 * here is what you can do about it. Presenting them as two separate lists made
 * the second one easy to scroll past, and there is no reading of clinical risk
 * on which "an allergy that was discussed and never written down" belongs below
 * the fold.
 *
 * Everything here is a pure function of (result, sources, note). Nothing calls
 * a model and nothing reads component state, so every classification below is
 * testable on its own — which is the only way the highlight offsets and the
 * attribution get to be trusted.
 *
 * WHAT A LOCATED QUOTE MEANS, AND WHAT IT DOES NOT
 *
 * Finding the words establishes that the words are in that source. It says
 * nothing about whether the note's use of them is clinically right, and the
 * panel must never let the presence of a green "in the transcript" marker read
 * as a second opinion. That is why the review mark a clinician sets is kept
 * strictly apart from anything the check concluded.
 */

export type FindingKind = 'contradicted' | 'unsupported' | 'omission';

/** Where a passage sits in the note being edited. */
export type NoteLocation =
  | { status: 'located'; range: QuoteRange }
  /** Present more than once. Every occurrence is kept; none is chosen. */
  | { status: 'ambiguous'; ranges: QuoteRange[] }
  /** Not found — the model paraphrased, or the clinician has since edited it. */
  | { status: 'unlocated' };

export interface ReviewFinding {
  /**
   * Stable across re-checks for the same content, so a review mark survives
   * one. Derived from what the finding IS rather than from its position in the
   * list, which changes whenever the model reorders its answer.
   */
  id: string;
  kind: FindingKind;
  /**
   * For a claim: what the note asserts. For an omission: what the sources
   * establish that the note does not reflect.
   */
  statement: string;
  section: ClaimSection;
  /** The quote the finding rests on. Empty for an unsupported claim, by design. */
  quote: string;
  /** Which stored source the quote is in, and where. Never the model's word for it. */
  source: SourceMatch;
  /** Where `statement` sits in the note, when it can be located reliably. */
  inNote: NoteLocation;
  /**
   * The check cited a passage that is not in any source.
   *
   * Distinct from having no quote at all, and the difference matters. An
   * unsupported claim carries no evidence BY DESIGN — the check is told to
   * return an empty quote rather than invent one — while this is a citation
   * that was offered and turned out to be fabricated. Reporting them with the
   * same words would either accuse the check of failing when it behaved
   * correctly, or hide that it made something up.
   *
   * Only reachable for a contradicted claim: checkEvidence demotes any other
   * status whose quote fails verification, and keeps the contradiction because
   * the warning may well be right even when the citation is not.
   */
  citationFailed: boolean;
  category?: OmissionCategory;
}

/** Worst first. The order a clinician should meet them in. */
const KIND_ORDER: Record<FindingKind, number> = {
  contradicted: 0,
  omission: 1,
  unsupported: 2,
};

export const FINDING_LABELS: Record<FindingKind, string> = {
  contradicted: 'Contradicted by a source',
  unsupported: 'No supporting source',
  omission: 'Discussed, possibly not documented',
};

/**
 * What each finding is actually telling the clinician, in one line.
 *
 * Written to describe the evidence rather than to instruct. An editing
 * instruction ("remove this line") in the same breath as a clinical
 * observation invites the second to be read with the authority of the first,
 * and this check has not earned that: it is one model's reading of a
 * transcript. The actions live on buttons, where they are clearly the
 * clinician's to take.
 */
export const FINDING_MEANING: Record<FindingKind, string> = {
  contradicted:
    'A source says something materially different from this line. Both are shown; the check does not decide which is right.',
  unsupported:
    'This line was not found in the transcript, the chart, or any accepted addition. It may still be correct and simply undocumented.',
  omission:
    'A source establishes this and the note does not appear to reflect it. Content is often left out on purpose, and this cannot tell the difference.',
};

/**
 * Turns a grounding result into findings, each located against the real sources.
 *
 * Supported and chart-backed claims are not findings and are not listed. A
 * panel that enumerated every correctly grounded line would bury two flags in
 * forty rows, and the clinician would stop opening it — the failure mode every
 * alert in this product is written against.
 */
export function buildFindings(
  claims: readonly GroundedClaim[],
  omissions: readonly NoteOmission[],
  sources: readonly ReviewSource[],
  note: string,
): ReviewFinding[] {
  const findings: ReviewFinding[] = [];

  for (const claim of claims) {
    if (claim.status !== 'contradicted' && claim.status !== 'unsupported') continue;
    findings.push({
      id: findingId(claim.status, claim.text, claim.evidence),
      kind: claim.status,
      statement: claim.text,
      section: claim.section,
      quote: claim.evidence,
      source: locateQuote(claim.evidence, sources),
      inNote: locateInNote(claim.text, note),
      citationFailed: claim.evidenceVerified === false,
    });
  }

  for (const omission of omissions) {
    findings.push({
      id: findingId('omission', omission.summary, omission.quote),
      kind: 'omission',
      statement: omission.summary,
      // An omission is by definition not in a section of the note yet, so it
      // has no section of its own. The clinician picks one when they insert it.
      section: 'other',
      quote: omission.quote,
      source: locateQuote(omission.quote, sources),
      // Nothing to find: the finding is that it is absent. Claiming to have
      // searched would be the wrong shape of answer.
      inNote: { status: 'unlocated' },
      // checkOmissions has already dropped any omission whose quote is not in
      // the sources, so one that reaches here was never uncited.
      citationFailed: false,
      category: omission.category,
    });
  }

  return findings.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
}

/**
 * Where the note says this, if it says it once.
 *
 * A model paraphrases the note when it reports a claim, so a miss here is
 * ordinary rather than a fault — and it is the reason "Show in note" appears
 * only when there is one place to show. Highlighting the first of three
 * matching lines would send the clinician to correct the wrong sentence.
 */
export function locateInNote(statement: string, note: string): NoteLocation {
  const { ranges } = findOccurrences(note, statement);
  if (ranges.length === 0) return { status: 'unlocated' };
  if (ranges.length === 1) return { status: 'located', range: ranges[0]! };
  return { status: 'ambiguous', ranges };
}

/**
 * A stable identifier for a finding.
 *
 * FNV-1a over the content. Not a cryptographic hash and not trying to be: this
 * is a React key and a lookup for a review mark, both of which need
 * determinism and neither of which needs collision resistance against an
 * adversary. It never leaves the browser and never reaches a log — a hash of
 * note text is still derived from note text.
 */
export function findingId(kind: string, statement: string, quote: string): string {
  const input = `${kind} ${statement.trim()} ${quote.trim()}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${kind}-${hash.toString(36)}`;
}

// ---------------------------------------------------------------------------
// Review marks
// ---------------------------------------------------------------------------

/**
 * What the clinician decided about a finding.
 *
 * Kept in a map beside the findings rather than on them, because the findings
 * are rebuilt from scratch on every check and a mark has to outlive that.
 *
 * There is no "dismissed" or "not a problem". A mark says a person looked;
 * it does not say the check was wrong, and offering a button that claimed
 * otherwise would put a clinical judgement in the panel's mouth.
 */
export interface ReviewMark {
  /** The statement as it read when the mark was set. */
  statement: string;
  kind: FindingKind;
}

export type ReviewMarks = ReadonlyMap<string, ReviewMark>;

export function markReviewed(marks: ReviewMarks, finding: ReviewFinding): Map<string, ReviewMark> {
  const next = new Map(marks);
  next.set(finding.id, { statement: finding.statement, kind: finding.kind });
  return next;
}

export function clearMark(marks: ReviewMarks, findingId: string): Map<string, ReviewMark> {
  const next = new Map(marks);
  next.delete(findingId);
  return next;
}

/**
 * Which marks still mean anything after the note was edited.
 *
 * A mark records that a clinician read a particular line against its sources.
 * Edit that line and the reading was of text that no longer exists, so the mark
 * goes; edit a different section and it stands, because nothing about what they
 * checked has changed. Clearing every mark on every keystroke would make the
 * feature unusable on a note that needs several corrections — which is every
 * note it is useful on.
 *
 * Omission marks never survive an edit. An omission is a claim about the whole
 * note ("this is not in here anywhere"), and any edit can be the one that
 * documents it.
 */
export function marksAfterNoteEdit(marks: ReviewMarks, note: string): Map<string, ReviewMark> {
  const next = new Map<string, ReviewMark>();
  for (const [id, mark] of marks) {
    if (mark.kind === 'omission') continue;
    if (findOccurrences(note, mark.statement).ranges.length > 0) next.set(id, mark);
  }
  return next;
}

export interface ReviewProgress {
  total: number;
  reviewed: number;
  open: number;
}

/**
 * How much of the list the clinician has been through.
 *
 * Reported separately from the check's own conclusion everywhere it is shown.
 * "No issues were flagged" is a statement about a model's reading; "you have
 * been through all three" is a statement about a person. Collapsing them into
 * one reassuring line is how a panel ends up implying a note was checked by
 * someone when it was not.
 */
export function reviewProgress(findings: readonly ReviewFinding[], marks: ReviewMarks): ReviewProgress {
  const reviewed = findings.filter((f) => marks.has(f.id)).length;
  return { total: findings.length, reviewed, open: findings.length - reviewed };
}

// ---------------------------------------------------------------------------
// Targeted corrections
// ---------------------------------------------------------------------------

/**
 * Which of the note's own headings a revision touched.
 *
 * The correction flow asks for a change to one section and gets a whole note
 * back, because a patch is not reviewable. Naming the sections that moved is
 * what turns that whole-note diff into something a clinician can check at a
 * glance — and it is checked rather than trusted, since "leave the other
 * sections alone" is an instruction to a model, not a guarantee.
 *
 * Compared on collapsed whitespace: a model that re-wraps a paragraph has not
 * changed the section, and reporting that as a stray edit would train the
 * clinician to dismiss the warning.
 *
 * PR #82 introduces `changedSections` in src/lib/noteRefineScope.ts doing this
 * same job for whole-note refinement. The duplication is deliberate and
 * temporary: keeping it here means neither branch has to land before the other.
 * Whichever merges second should delete its copy and import the survivor.
 */
export function changedHeadings(
  before: string,
  after: string,
  headings: readonly string[],
): string[] {
  if (headings.length === 0) return [];
  const a = sectionMap(before, headings);
  const b = sectionMap(after, headings);
  // Neither side parsed: there is nothing to compare, and "nothing else
  // changed" would be a claim this cannot support.
  if (a.size === 0 && b.size === 0) return [];

  return headings.filter((heading) => {
    const left = (a.get(heading) ?? '').replace(/\s+/g, ' ').trim();
    const right = (b.get(heading) ?? '').replace(/\s+/g, ' ').trim();
    return left !== right;
  });
}

/**
 * Puts a line into a named section, leaving every other character alone.
 *
 * Used to preview inserting an omission. Deliberately not a model call: the
 * clinician has already read the quote and chosen where it goes, so asking a
 * model to place it would add a way to get it wrong and nothing else.
 *
 * The note is edited as a string rather than reassembled from parsed sections.
 * splitByHeadings trims each body, so rebuilding from it would silently
 * reformat the whole note — and a preview that quietly rewrites parts the
 * clinician did not ask about is not a preview.
 */
export function insertIntoSection(
  note: string,
  heading: string,
  text: string,
  headings: readonly string[],
): string {
  const addition = text.trim();
  if (!addition) return note;

  const lines = note.split('\n');
  const headingLine = lines.findIndex((line) => headingOf(line, headings) === heading);
  if (headingLine < 0) {
    // The section is not in this note. Appending under a new heading would be
    // inventing structure; the caller offers only headings the note has.
    return note;
  }

  let end = lines.length;
  for (let i = headingLine + 1; i < lines.length; i++) {
    if (headingOf(lines[i]!, headings)) {
      end = i;
      break;
    }
  }

  // Behind any trailing blank lines, so the new line joins the section rather
  // than floating between it and the next heading.
  let at = end;
  while (at > headingLine + 1 && !lines[at - 1]!.trim()) at--;

  return [...lines.slice(0, at), addition, ...lines.slice(at)].join('\n');
}

/**
 * Reads a line as a heading, tolerating how notes decorate them.
 *
 * `## Plan`, `**Plan:**`, `Plan:` and `PLAN` are all the Plan heading, matching
 * what splitByHeadings accepts. Strict about position for the same reason it
 * is: a heading is only a heading at the start of a line, so "the plan is to
 * review in a week" does not open a section.
 */
function headingOf(line: string, headings: readonly string[]): string | null {
  const bare = line
    .trim()
    .replace(/^[#*_\s]+/, '')
    .replace(/[:*_\s]+$/, '')
    .trim();
  if (!bare) return null;
  return headings.find((h) => h.trim().toLowerCase() === bare.toLowerCase()) ?? null;
}

function sectionMap(note: string, headings: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const lines = note.split('\n');
  let current: string | null = null;
  for (const line of lines) {
    const heading = headingOf(line, headings);
    if (heading) {
      current = heading;
      if (!out.has(heading)) out.set(heading, '');
      continue;
    }
    if (current) out.set(current, `${out.get(current) ?? ''}\n${line}`);
  }
  return out;
}
