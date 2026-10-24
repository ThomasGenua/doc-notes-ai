/**
 * Server copy of src/lib/formDocument.ts. The approved PDF is rendered here
 * from the draft row, not from text the browser sends, so the file matches
 * the answers that were approved.
 */

interface Field {
  id: string; label: string; required?: boolean; section?: string; unit?: string;
}
interface Answer {
  state?: string; value?: string; limitation?: string | null;
}

const UNANSWERED = new Set(['suggested', 'needs-info', 'conflict', 'rejected']);

function unanswered(answer: Answer | undefined): boolean {
  if (!answer) return true;
  if (answer.state && UNANSWERED.has(answer.state)) return true;
  return !(answer.value ?? '').trim();
}

function describe(answer: Answer | undefined): string {
  switch (answer?.state) {
    case 'suggested': return 'a drafted suggestion was never reviewed';
    case 'conflict': return 'the records disagree and the clinician has not resolved it';
    case 'rejected': return 'the suggested answer was rejected';
    case 'needs-info': return answer.limitation ?? 'the records do not answer this';
    default: return 'left blank';
  }
}

export function renderApprovedForm(name: string, version: number, fields: Field[], answers: Record<string, Answer>, patientLabel: string, approvedAt: string | null): string {
  const lines: string[] = [];
  if (!approvedAt) lines.push('*** DRAFT — NOT APPROVED — NOT FOR SUBMISSION ***', '');
  lines.push(name, `Template version ${version}`, '─'.repeat(64), `Patient: ${patientLabel}`);
  lines.push(approvedAt ? `Approved by the clinician: ${approvedAt}` : 'Approved: not yet approved', '─'.repeat(64), '');
  const sections: string[] = [];
  for (const field of fields) {
    const section = field.section ?? '';
    if (!sections.includes(section)) sections.push(section);
  }
  for (const section of sections) {
    if (section) lines.push(section.toUpperCase(), '');
    for (const field of fields.filter(item => (item.section ?? '') === section)) {
      const answer = answers[field.id];
      lines.push(`${field.label}${field.required ? ' *' : ''}`);
      if (unanswered(answer)) lines.push(`  [ NOT ANSWERED — ${describe(answer)} ]`);
      else {
        const unit = field.unit && answer?.value && !String(answer.value).includes(field.unit) ? ` ${field.unit}` : '';
        lines.push(`  ${answer?.value ?? ''}${unit}`);
        if (answer?.state === 'edited' || answer?.state === 'clinician') lines.push('  (written by the clinician)');
      }
      lines.push('');
    }
  }
  lines.push('─'.repeat(64));
  lines.push(approvedAt ? 'This document was approved by the clinician named on the account that produced it.' : 'This document has not been approved.');
  lines.push('Generated from a patient record. Generation is not submission: this document');
  lines.push('has not been sent, filed, or delivered to anyone by producing it.');
  if (!approvedAt) lines.push('', '*** DRAFT — NOT APPROVED — NOT FOR SUBMISSION ***');
  return lines.join('\n');
}
