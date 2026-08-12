/**
 * Renders the chart material that was available when a note was generated.
 *
 * The generator injects allergies, medications and active problems into its
 * prompt, so a SOAP note legitimately contains lines that were never spoken
 * aloud. The grounding check needs the same material or it reports every one of
 * them as unsupported — and a panel that flags correct content is worse than no
 * panel, because the clinician learns to dismiss it.
 *
 * The server builds its own header from the same object for voice-to-note, so
 * the two strings are formatted differently. That is deliberate and harmless:
 * evidence matching normalises whitespace, case and punctuation away, so only
 * the facts have to agree, and both are derived from the one context object the
 * caller holds. Sharing a formatter across the two packages would be the only
 * way to keep the formatting identical, and the formatting is not what matters.
 */

export interface ChartContext {
  name?: string;
  age?: number;
  allergies?: string[];
  medications?: string[];
  problems?: string[];
}

const list = (values?: string[]) => values?.filter(Boolean).join(', ') || '';

export function formatChartContext(context?: ChartContext | null): string {
  if (!context) return '';

  const lines: string[] = [];
  // The name is deliberately omitted. It is in the generator's prompt because
  // it addresses the patient, but here it would let a note that names the wrong
  // person match against the chart and pass as supported.
  if (typeof context.age === 'number') lines.push(`Age: ${context.age}`);

  const allergies = list(context.allergies);
  const medications = list(context.medications);
  const problems = list(context.problems);

  if (allergies) lines.push(`Known allergies: ${allergies}`);
  if (medications) lines.push(`Current medications: ${medications}`);
  if (problems) lines.push(`Active problems: ${problems}`);

  return lines.join('\n');
}
