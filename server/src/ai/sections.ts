/** The canonical SOAP structure supplied to every note-generation request. */

export interface PromptSection {
  heading: string;
  instruction?: string;
}

/** Matches SOAP_SECTIONS on the client. */
export const SOAP_SECTIONS: readonly PromptSection[] = [
  { heading: 'Subjective', instruction: 'History as reported, including pertinent positives and negatives.' },
  { heading: 'Objective', instruction: 'Examination findings, vitals and results actually stated.' },
  { heading: 'Assessment', instruction: 'Clinical impression. Supply supported OHIP diagnostic suggestions separately for physician confirmation.' },
  { heading: 'Plan', instruction: 'Investigations, treatment, follow-up and safety-netting.' },
] as const;

/** The server renders these fields into the four headings after validating codes. */
export function sectionsToPrompt(sections: readonly PromptSection[]): string {
  return [
    'Fill each SOAP narrative field in the JSON object. Write "Not documented" for missing information.',
    ...sections.map(section => `${section.heading.toLowerCase()} — ${section.instruction ?? ''}`),
  ].join('\n');
}
