/** The canonical SOAP structure supplied to every note-generation request. */

export interface PromptSection {
  heading: string;
  instruction?: string;
}

/** Matches SOAP_SECTIONS on the client. */
export const SOAP_SECTIONS: readonly PromptSection[] = [
  { heading: 'Subjective', instruction: 'History as reported, including pertinent positives and negatives.' },
  { heading: 'Objective', instruction: 'Examination findings, vitals and results actually stated.' },
  { heading: 'Assessment', instruction: 'Clinical impression. Add ICD-10 codes only where confident.' },
  { heading: 'Plan', instruction: 'Investigations, treatment, follow-up and safety-netting.' },
] as const;

/**
 * Renders the section list into the instruction block of a user message.
 *
 * The heading is repeated verbatim, on its own line, because that exact string
 * is what the client's parser then looks for. "Not documented" is required
 * rather than allowing an omitted heading: a section that is absent from the
 * output is indistinguishable from one the parser failed to find, and the two
 * need different responses.
 */
export function sectionsToPrompt(sections: readonly PromptSection[]): string {
  const lines = sections.map((section, i) => {
    const instruction = section.instruction ? ` — ${section.instruction}` : '';
    return `${i + 1}. ${section.heading}${instruction}`;
  });

  return [
    'Use exactly these sections, in this order, each introduced by its heading followed by a colon on its own line:',
    ...lines,
    '',
    'Do not add, rename, merge or reorder sections. If nothing in the transcript belongs under a heading, keep the heading and write "Not documented".',
  ].join('\n');
}
