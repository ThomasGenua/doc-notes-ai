import { BLANK, normalizeTrigger, type SmartPhrase } from './smartPhrases';
import type { Translate } from './uiMessages';

/**
 * Starter notes by visit type, offered when a doctor starts a typed note.
 *
 * Every field the doctor has to supply is a "***" blank, so a note started
 * from a template cannot be signed until each blank is filled or deleted (see
 * unfilledBlanks). Nothing here pre-fills a finding, a normal exam, a denial or
 * an action taken: a starter that says "Lungs clear" becomes the legal record
 * the moment a busy doctor signs without reading it.
 *
 * The note body stays in English, like the rest of the note text; only the
 * template names and descriptions follow the interface language.
 */

export type VisitTemplateId = 'annual' | 'follow-up' | 'acute' | 'mental-health' | 'prenatal';

export interface VisitTemplate {
  id: VisitTemplateId;
  body: string;
}

const soap = (s: string[], o: string[], a: string[], p: string[], extra?: { heading: string; lines: string[] }) =>
  [
    `SUBJECTIVE:\n${s.join('\n')}`,
    `OBJECTIVE:\n${o.join('\n')}`,
    ...(extra ? [`${extra.heading}:\n${extra.lines.join('\n')}`] : []),
    `ASSESSMENT:\n${a.join('\n')}`,
    `PLAN:\n${p.join('\n')}`,
  ].join('\n\n');

export const VISIT_TEMPLATES: VisitTemplate[] = [
  {
    id: 'annual',
    body: soap(
      ['Annual health exam. Concerns raised today: ***', 'Interval history: ***', 'Medications: ***', 'Allergies: ***', 'Lifestyle (smoking, alcohol, activity, diet), as discussed: ***', 'Preventive care discussed: ***'],
      ['Vitals: BP ***, HR ***, Wt ***, Ht ***', 'Examination: ***'],
      ['1. ***'],
      ['1. ***', 'Follow-up: ***'],
    ),
  },
  {
    id: 'follow-up',
    body: soap(
      ['Follow-up of ***.', 'Since last visit: ***', 'Medications and side effects reported: ***'],
      ['Vitals: BP ***, HR ***', 'Pertinent findings: ***'],
      ['1. *** - status: ***'],
      ['1. ***', 'Follow-up: ***'],
    ),
  },
  {
    id: 'acute',
    body: soap(
      ['Presenting complaint: ***', 'Onset and duration: ***', 'Severity: ***', 'Associated symptoms reported: ***', 'Relevant history: ***'],
      ['Vitals: BP ***, HR ***, RR ***, Temp ***, SpO2 ***', 'Examination: ***'],
      ['1. ***'],
      ['1. ***', 'Return precautions given: ***'],
    ),
  },
  {
    id: 'mental-health',
    body: soap(
      ['Reason for visit: ***', 'Mood, sleep and function as reported: ***', 'Stressors and supports: ***', 'Substance use, as discussed: ***', 'Screening scores, if done: ***'],
      ['Mental status observations: ***'],
      ['1. ***'],
      ['1. ***', 'Follow-up: ***'],
      { heading: 'SAFETY', lines: ['Safety assessment as performed and discussed: ***'] },
    ),
  },
  {
    id: 'prenatal',
    body: soap(
      ['Gestational age: *** (dating method: ***)', 'Symptoms and concerns reported: ***', 'Fetal movement as reported: ***'],
      ['BP ***, Wt ***', 'Fundal height: ***', 'Fetal heart rate: ***', 'Urine, if done: ***'],
      ['1. ***'],
      ['1. ***', 'Next visit: ***'],
    ),
  },
];

/** Names and one-line descriptions in the interface language. Literal keys so the catalog check can see them. */
export function visitTemplateLabels(ui: Translate): Record<VisitTemplateId, { name: string; description: string }> {
  return {
    annual: { name: ui('Annual health exam'), description: ui('History, preventive care discussed, exam and plan') },
    'follow-up': { name: ui('Follow-up visit'), description: ui('Interval change, medications, status and plan') },
    acute: { name: ui('Acute visit'), description: ui('Presenting complaint, exam, plan and return precautions') },
    'mental-health': { name: ui('Mental health visit'), description: ui('Reported symptoms, observations and safety discussion') },
    prenatal: { name: ui('Prenatal visit'), description: ui('Gestation, symptoms, measurements and next visit') },
  };
}

/**
 * Turns "___" style blanks in a doctor's own saved templates into "***", so
 * they block signing the same way. Older templates were written with
 * underscores, which the sign check never saw.
 */
export function normalizeBlanks(text: string): string {
  return text.replace(/_{3,}/g, BLANK);
}

/** A saved SOAP template as note text, with its blanks made signable-checkable. */
export function customTemplateBody(t: { subjective?: string; objective?: string; assessment?: string; plan?: string }): string {
  return normalizeBlanks(
    `SUBJECTIVE:\n${t.subjective || ''}\n\nOBJECTIVE:\n${t.objective || ''}\n\nASSESSMENT:\n${t.assessment || ''}\n\nPLAN:\n${t.plan || ''}`,
  );
}

/**
 * Expands smart phrase shortcuts written inside a template (".htn"), using the
 * same shortcut rules as typing: only at the start or after whitespace, and only
 * known shortcuts. Unknown ones are left as typed.
 */
export function expandTemplatePhrases(text: string, phrases: SmartPhrase[]): string {
  const byTrigger = new Map(phrases.map((p) => [normalizeTrigger(p.trigger), p.expansion]));
  return text.replace(/(^|\s)(\.[A-Za-z0-9][A-Za-z0-9_-]{0,23})(?=$|[\s,;:])/gm, (whole, lead: string, trigger: string) => {
    const expansion = byTrigger.get(trigger.toLowerCase());
    return expansion === undefined ? whole : lead + expansion;
  });
}

export type TemplateMode = 'replace' | 'append';

/** Whether applying a template could lose text the doctor already wrote. */
export function templateNeedsConfirm(current: string): boolean {
  return current.trim().length > 0;
}

/** The note text after applying a template. An empty note just takes the template. */
export function applyTemplateText(current: string, body: string, mode: TemplateMode): string {
  if (!templateNeedsConfirm(current) || mode === 'replace') return body;
  return `${current.trimEnd()}\n\n${body}`;
}
