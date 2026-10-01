import { isClinicianAuthored, isUnanswered, isUnreviewedProposal, type FieldAnswer } from '@/lib/formAnswer';
import { templateSections, type FormTemplate } from '@/lib/formTemplate';

/**
 * The finished document, rendered once and used for both the preview and the
 * export.
 *
 * One function, deliberately. A preview and an export produced by separate code
 * agree until one of them is changed, and the failure is invisible from inside
 * the app: the clinician approves what they read on screen and a different
 * document leaves the building. Sharing the renderer makes them the same
 * artifact by construction rather than by discipline.
 *
 * What the rendering has to get right, and why each one is a way a correct
 * document becomes a misleading one:
 *
 *   An unanswered field stays visible as unanswered. Dropping it would let the
 *   form read as complete, and a reader has no way to know a question was
 *   asked.
 *
 *   A clinician's own words are marked as theirs. On a form that carries a
 *   signature, who wrote a sentence is part of what is being attested.
 *
 *   A draft says so on every page. An unapproved document that looks finished
 *   is the one most likely to be sent by accident.
 *
 *   Source dates are never presented as the date of the document. A note
 *   written in March is evidence; it is not when this form was completed, and
 *   conflating them would misdate an attestation.
 */

export interface DocumentContext {
  patientLabel: string;
  /** ISO timestamp of the clinician's approval, or null while it is a draft. */
  approvedAt: string | null;
}

const RULE = '─'.repeat(64);

export function renderFormDocument(
  template: FormTemplate,
  answers: Record<string, FieldAnswer>,
  context: DocumentContext,
): string {
  const lines: string[] = [];
  const approved = Boolean(context.approvedAt);

  if (!approved) {
    // First line, before anything else, and repeated at the end. A draft that
    // announces itself only in a footer is a draft somebody prints the top of.
    lines.push('*** DRAFT — NOT APPROVED — NOT FOR SUBMISSION ***', '');
  }

  lines.push(template.name);
  lines.push(`Template version ${template.version}`);
  lines.push(RULE);
  lines.push(`Patient: ${context.patientLabel}`);
  lines.push(
    approved
      ? `Approved by the clinician: ${new Date(context.approvedAt!).toISOString()}`
      : 'Approved: not yet approved',
  );
  lines.push(RULE, '');

  for (const section of templateSections(template)) {
    if (section) {
      lines.push(section.toUpperCase());
      lines.push('');
    }

    for (const field of template.fields.filter((f) => (f.section ?? '') === section)) {
      const answer = answers[field.id];
      lines.push(`${field.label}${field.required ? ' *' : ''}`);

      if (!answer || isUnanswered(answer) || isUnreviewedProposal(answer)) {
        // Named by which kind of unanswered it is. "The records do not say" and
        // "the records disagree" are different things to tell a reader, and
        // both are different from a blank line. A suggestion nobody reviewed
        // is in this group too: the model's words do not go on the form until
        // a person has accepted them.
        lines.push(`  [ NOT ANSWERED — ${describeUnanswered(answer)} ]`);
      } else {
        const unit = field.unit && answer.value && !answer.value.includes(field.unit) ? ` ${field.unit}` : '';
        for (const line of wrap(`${answer.value}${unit}`, 72)) lines.push(`  ${line}`);
        if (isClinicianAuthored(answer)) {
          lines.push('  (written by the clinician)');
        }
      }
      lines.push('');
    }
  }

  lines.push(RULE);
  lines.push(
    approved
      ? 'This document was approved by the clinician named on the account that produced it.'
      : 'This document has not been approved.',
  );
  // Said on the artifact itself, not only in the UI that produced it. A file
  // outlives the screen it came from.
  lines.push('Generated from a patient record. Generation is not submission: this document');
  lines.push('has not been sent, filed, or delivered to anyone by producing it.');
  if (!approved) lines.push('', '*** DRAFT — NOT APPROVED — NOT FOR SUBMISSION ***');

  return lines.join('\n');
}

function describeUnanswered(answer: FieldAnswer | undefined): string {
  if (!answer) return 'no answer recorded';
  switch (answer.state) {
    case 'suggested':
      return 'a drafted suggestion was never reviewed';
    case 'conflict':
      return 'the records disagree and the clinician has not resolved it';
    case 'rejected':
      return 'the suggested answer was rejected';
    case 'needs-info':
      return answer.limitation ?? 'the records do not answer this';
    default:
      return 'left blank';
  }
}

/**
 * Wraps at a column so a long answer neither truncates nor runs off the page.
 *
 * Breaks on spaces where it can and hard-breaks a word longer than the column,
 * because a URL or an identifier is a real thing to find in a clinical field
 * and silently dropping its tail would change what the form says.
 */
export function wrap(value: string, columns: number): string[] {
  const out: string[] = [];
  for (const paragraph of value.split('\n')) {
    if (!paragraph.trim()) {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      let token = word;
      while (token.length > columns) {
        if (line) {
          out.push(line);
          line = '';
        }
        out.push(token.slice(0, columns));
        token = token.slice(columns);
      }
      if (!line) line = token;
      else if (line.length + 1 + token.length <= columns) line += ` ${token}`;
      else {
        out.push(line);
        line = token;
      }
    }
    if (line) out.push(line);
  }
  return out;
}
