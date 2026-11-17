/** Same text as PATIENT_REPORTED_HEADING in src/lib/intakeNote.ts, which builds the block. */
export const PATIENT_REPORTED_HEADING = 'Patient-reported before the visit (pre-visit intake, not confirmed by the clinician)';
const oneLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, ' / ').replace(/\s+/g, ' ').trim();
/**
 * A pre-charted draft is built in the browser from the visit starter and the
 * patient's answers. Before it is filed, check what makes it safe: the
 * patient's words sit under the patient-reported heading, each chosen answer
 * is there as one line, and "***" blanks remain so it cannot be signed untouched.
 */
export function preChartTextProblem(notes: string, answers: Partial<Record<string, string>>): string | null {
  const start = notes.indexOf(`${PATIENT_REPORTED_HEADING},`);
  if (start < 0) return "The pre-chart must label the patient's answers as patient-reported.";
  if (!notes.includes('***')) return "The pre-chart must keep the starter's *** blanks so it cannot be signed untouched.";
  const block = notes.slice(start).split(/\n\s*\n|\n(?=[A-Z][A-Z ]+:)/)[0]!;
  for (const value of Object.values(answers)) {
    const line = oneLine(value ?? '');
    if (line && !block.includes(`: ${line}`)) return 'The pre-chart does not match the selected patient answers. Reload and try again.';
  }
  return null;
}

