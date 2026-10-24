import { locateHeadings, type TemplateSection } from './noteTemplate';
import { noteBlocks } from './noteRevision';

export const MAX_VISIT_PROBLEMS = 5; // Four real sections each, within the existing twenty-section ceiling.
export const MAX_PROBLEM_NAME = 48;
export function validVisitProblems(names: readonly string[]): boolean {
  return names.length > 0 && names.length <= MAX_VISIT_PROBLEMS &&
    names.every(name => !!name.trim() && name.trim().length <= MAX_PROBLEM_NAME && !/[\r\n:]/.test(name)) &&
    new Set(names.map(name => name.trim().toLowerCase())).size === names.length;
}

/** Labels already used as per-problem headings. Bodies are not returned. */
export function topicLabelsFromNote(note: string): string[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const match of note.matchAll(/^P\d+ — (.+?) — (?:History|Assessment|Plan|Follow-up)\s*$/gm)) {
    const label = match[1].trim();
    const key = label.toLowerCase();
    if (label && !seen.has(key)) { seen.add(key); labels.push(label); }
  }
  return labels;
}

/** Topics are clinician-entered agenda labels, NOT diagnostic assertions or clinical source evidence. */
export function problemVisitSections(names: readonly string[]): TemplateSection[] {
  if (!validVisitProblems(names)) throw new Error('Enter one to five distinct, single-line problem labels (48 characters each).');
  return names.flatMap((name, index) => {
    const prefix = `P${index + 1} — ${name.trim()} — `;
    const source = 'Only facts stated in the transcript or provided chart context. The heading is an agenda label, not evidence of a diagnosis. Do not invent details; use "Not documented" when absent.';
    return [
      { heading: `${prefix}History`, role: 'subjective' as const, instruction: `Reported history and stated examination findings for this topic. ${source}` },
      { heading: `${prefix}Assessment`, role: 'assessment' as const, instruction: `Clinician's impression and uncertainty for this topic. ${source}` },
      { heading: `${prefix}Plan`, role: 'plan' as const, instruction: `Agreed treatment and investigations for this topic. Keep considered options distinct from committed actions. ${source}` },
      { heading: `${prefix}Follow-up`, role: 'plan' as const, instruction: `Follow-up interval, monitoring and safety-netting actually discussed for this topic. ${source}` },
    ];
  });
}

/** Replace only the selected section's body, retaining all other bytes and headings. */
export function editProblemSection(note: string, headings: readonly string[], heading: string, body: string): string {
  const blocks = noteBlocks(note, headings);
  const block = blocks?.find(value => value.heading === heading);
  const hit = locateHeadings(note, headings).find(value => value.heading === heading);
  if (!block || !hit) throw new Error('Keep all original headings before editing a section.');
  // A new heading inside the body makes subsequent locks ambiguous. Refuse it.
  if (locateHeadings(body, headings).length) throw new Error('Section text cannot contain another section heading.');
  return note.slice(0, hit.end) + '\n' + body + '\n\n' + note.slice(block.end);
}
