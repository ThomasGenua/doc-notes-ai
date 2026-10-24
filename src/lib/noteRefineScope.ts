import { splitByHeadings } from '@/lib/noteTemplate';

/**
 * Did a scoped refinement stay inside the section it was scoped to?
 *
 * The request asks the model to return every other section unchanged. That is
 * an instruction, and instructions to a model are not guarantees, so it is
 * checked rather than assumed.
 *
 * Checked rather than *enforced*: the alternative is to splice the target
 * section back into the original text and discard the rest of the response,
 * which is guaranteed correct and silently throws away a change the model may
 * have made for a reason — a contradiction it noticed, a heading it had to fix.
 * A clinician approving a diff is the control this app already relies on
 * everywhere else; this makes sure that diff comes with the sections named,
 * rather than leaving them to be spotted in a wall of green and red.
 *
 * Comparison is on normalised whitespace. A model that re-wraps a paragraph at
 * a different column has not changed the section, and reporting that as a stray
 * edit would train the clinician to dismiss the warning.
 */
export function changedSections(
  before: string,
  after: string,
  headings: readonly string[],
): string[] {
  if (headings.length === 0) return [];

  const a = splitByHeadings(before, headings);
  const b = splitByHeadings(after, headings);

  // If neither side parsed into sections, there is nothing to compare and
  // saying "nothing else changed" would be a claim this cannot support.
  if (Object.keys(a.sections).length === 0) return [];

  return headings.filter((heading) => {
    const left = normalize(a.sections[heading] ?? '');
    const right = normalize(b.sections[heading] ?? '');
    return left !== right;
  });
}

/** Sections other than the one that was asked for. */
export function straySections(
  before: string,
  after: string,
  headings: readonly string[],
  scope: string | null,
): string[] {
  if (!scope) return [];
  return changedSections(before, after, headings).filter(
    (heading) => heading.toLowerCase() !== scope.toLowerCase(),
  );
}

function normalize(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}
