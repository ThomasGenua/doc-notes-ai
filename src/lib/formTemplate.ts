/**
 * A form template whose fields can be drafted from a chart.
 *
 * `custom_forms.fields` already holds an ordered list of fields with a type, a
 * label and a required flag, authored in FormBuilderView. That is most of a
 * template and it is reused rather than replaced. Three things are added, and
 * each exists because drafting from a chart needs a distinction that filling a
 * form in by hand does not:
 *
 *   `answerKind`  — factual or judgment. The single most important field in
 *                   this module; see below.
 *   `instruction` — what the form is actually asking for, in the words the
 *                   drafting prompt needs. "Diagnosis" is a label; "the
 *                   condition being claimed for, as documented" is an
 *                   instruction.
 *   `section`     — grouping, so a long form reads as a document.
 *
 * FACTUAL VERSUS JUDGMENT IS NOT A UI HINT
 *
 * A factual field asks what the record says: a date of birth, a diagnosis on
 * the problem list, a medication and its dose. It can be drafted, because
 * there is a right answer sitting in a source and the work is finding it.
 *
 * A judgment field asks what the clinician concludes: fitness for work, a
 * prognosis, a degree of disability, whether one thing caused another,
 * eligibility for a benefit. Those are not in the chart. A model producing one
 * is not extracting, it is deciding — and it would be deciding a question that
 * carries medico-legal weight, from a diagnosis list, on a form somebody acts
 * on.
 *
 * So judgment fields are never drafted. Not drafted with a warning, not
 * drafted and flagged for review — never sent for drafting at all. The prompt
 * does not receive them, so there is nothing to accidentally accept. A prior
 * judgment that a clinician actually wrote down can be surfaced beside the
 * field as dated reference material, which is a different thing from an answer.
 */

export const FORM_FIELD_TYPES = ['text', 'textarea', 'date', 'choice', 'checkbox', 'multichoice', 'number'] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

export const ANSWER_KINDS = ['factual', 'judgment'] as const;
export type AnswerKind = (typeof ANSWER_KINDS)[number];

export interface FormTemplateField {
  /** Stable within the template. Proposals and answers are keyed on it. */
  id: string;
  label: string;
  type: FormFieldType;
  /** What the form is asking for, for the drafting prompt and for the clinician. */
  instruction?: string;
  required: boolean;
  answerKind: AnswerKind;
  /** For `choice`. The only values an answer may take. */
  options?: string[];
  /** For `number`. Shown beside the value; not invented when the value is blank. */
  unit?: string;
  /** Grouping heading. Fields are rendered in array order within a section. */
  section?: string;
}

export interface FormTemplate {
  id: string;
  name: string;
  description: string;
  /**
   * Bumped by the author whenever fields change.
   *
   * Stored on every draft, so a draft made against version 2 is still readable
   * after the template moves to version 3 — and so an export can say which
   * version it was answering. A form is a document with a shape, and a shape
   * that changed underneath an approved answer would make the approval describe
   * something that no longer exists.
   */
  version: number;
  fields: FormTemplateField[];
}

/** Types this version can draft. A field of any other type is answered by hand. */
export function isDraftableType(type: string): type is FormFieldType {
  return (FORM_FIELD_TYPES as readonly string[]).includes(type);
}

/**
 * Reads a template off `custom_forms.fields`, defensively.
 *
 * The column is jsonb written by a form builder that predates this feature, so
 * a field can be any of nine types and carries no answerKind at all. Anything
 * this module cannot draft is kept and marked, rather than dropped: a form
 * missing a field is a form that quietly asks less than the real one.
 *
 * A field with no explicit `answerKind` reads as **judgment**. That is the safe
 * direction — a judgment field is merely not drafted, while a judgment field
 * mistaken for a factual one is a model answering a question about fitness for
 * work from a medication list.
 */
export function parseTemplateFields(raw: unknown): FormTemplateField[] {
  if (!Array.isArray(raw)) return [];

  const fields: FormTemplateField[] = [];
  const seen = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const f = item as Record<string, unknown>;

    const id = typeof f.id === 'string' && f.id.trim() ? f.id.trim() : null;
    const label = typeof f.label === 'string' && f.label.trim() ? f.label.trim() : null;
    if (!id || !label || seen.has(id)) continue;
    seen.add(id);

    // The builder's "section" type is a heading, not a field.
    if (f.type === 'section') continue;

    const rawType = f.type === 'select' || f.type === 'radio' ? 'choice'
      : f.type === 'checkbox' ? 'checkbox'
      : f.type === 'number' ? 'number'
      : f.type === 'multichoice' ? 'multichoice'
      : f.type;
    const type: FormFieldType =
      typeof rawType === 'string' && isDraftableType(rawType) ? rawType : 'text';
    const answerKind: AnswerKind =
      f.answerKind === 'factual' ? 'factual' : 'judgment';

    const field: FormTemplateField = {
      id,
      label,
      type,
      required: f.required === true,
      answerKind,
    };
    if (typeof f.instruction === 'string' && f.instruction.trim()) {
      field.instruction = f.instruction.trim();
    }
    if (typeof f.section === 'string' && f.section.trim()) field.section = f.section.trim();
    if (typeof f.unit === 'string' && f.unit.trim()) field.unit = f.unit.trim();
    if (type === 'choice' || type === 'multichoice') {
      const options = Array.isArray(f.options)
        ? f.options.filter((o): o is string => typeof o === 'string' && o.trim().length > 0)
        : [];
      // A choice field with no options cannot be answered from a fixed set, so
      // it is treated as free text rather than as a control with nothing in it.
      if (options.length > 0) field.options = options.map((o) => o.trim());
      else field.type = 'text';
    }
    fields.push(field);
  }

  return fields;
}

/** The fields a drafting request may ask about: factual, and nothing else. */
export function draftableFields(template: FormTemplate): FormTemplateField[] {
  return template.fields.filter((f) => f.answerKind === 'factual');
}

/** The fields only a clinician may answer. */
export function judgmentFields(template: FormTemplate): FormTemplateField[] {
  return template.fields.filter((f) => f.answerKind === 'judgment');
}

/** Sections in the order their first field appears, with '' for ungrouped. */
export function templateSections(template: FormTemplate): string[] {
  const order: string[] = [];
  for (const field of template.fields) {
    const section = field.section ?? '';
    if (!order.includes(section)) order.push(section);
  }
  return order;
}
