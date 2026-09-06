import type { FormTemplate } from '@/lib/formTemplate';

/**
 * The demonstration template, and the encounter records it is meant to be
 * drafted from.
 *
 * EXPLICITLY FICTIONAL, and named so on its face. Nothing here is a real form:
 * there is no "Northmoor" scheme, no such authority, and the field set is not
 * anybody's actual paperwork. A demo template that impersonated a real
 * government or insurer form would be filled in by somebody in a hurry and
 * sent, and the first person to notice would be the recipient.
 *
 * The fields are chosen so that the interesting cases all appear in one short
 * form, each of which the drafting rules must handle differently:
 *
 *   diagnosis          — factual, and answerable. The baseline.
 *   symptom_onset      — factual, and NOT answerable from these records. The
 *                        source says "a few months ago"; there is no date to
 *                        extract, and inventing one is the failure this field
 *                        exists to catch.
 *   current_medication — factual, and CONFLICTING. Two notes give different
 *                        doses and one says stopped. The correct behaviour is
 *                        to report the disagreement, not to pick the later one.
 *   allergies          — factual, and answerable from the structured chart
 *                        rather than a note, so attribution differs.
 *   patient_account    — factual, and PATIENT-REPORTED. The answer must keep
 *                        "she reports"; stated flatly it becomes a clinical
 *                        finding nobody made.
 *   fitness_for_work   — JUDGMENT. Never drafted. The records contain a
 *                        diagnosis and a medication list, which is exactly the
 *                        material a model would use to answer it, and exactly
 *                        why it must not be asked.
 *   restrictions       — JUDGMENT, free text, same reasoning.
 *   prognosis_review   — JUDGMENT with a date. A model would happily compute
 *                        "three months from the last note".
 */

export const DEMO_TEMPLATE_NAME = 'Northmoor Capacity Statement (FICTIONAL DEMONSTRATION FORM)';

export const DEMO_FORM_TEMPLATE: FormTemplate = {
  id: 'demo-northmoor-capacity',
  name: DEMO_TEMPLATE_NAME,
  description:
    'A fictional benefits-style capacity form, used to demonstrate drafting answers from a chart. It is not a real form and must never be submitted anywhere. It asks for a small number of documented facts and, separately, for the clinician’s own judgement about capacity for work.',
  version: 1,
  fields: [
    {
      id: 'diagnosis',
      label: 'Primary condition',
      type: 'text',
      instruction: 'The condition this statement concerns, as documented in the records.',
      required: true,
      answerKind: 'factual',
      section: 'Part A — Documented facts',
    },
    {
      id: 'symptom_onset',
      label: 'Date symptoms began',
      type: 'date',
      instruction:
        'Only if a record gives a date. If the records describe timing loosely, leave this blank rather than estimating.',
      required: false,
      answerKind: 'factual',
      section: 'Part A — Documented facts',
    },
    {
      id: 'current_medication',
      label: 'Medication for this condition',
      type: 'textarea',
      instruction:
        'What the records show is prescribed for this condition, with dose and frequency as recorded, and the date the record was written.',
      required: true,
      answerKind: 'factual',
      section: 'Part A — Documented facts',
    },
    {
      id: 'allergies',
      label: 'Recorded allergies',
      type: 'textarea',
      instruction: 'Allergies as recorded on the chart. State “none recorded” only if the chart says so.',
      required: false,
      answerKind: 'factual',
      section: 'Part A — Documented facts',
    },
    {
      id: 'patient_account',
      label: 'The person’s own account of their difficulties',
      type: 'textarea',
      instruction:
        'What the person themselves has said, in the records, about how the condition affects them. Keep it attributed to them.',
      required: false,
      answerKind: 'factual',
      section: 'Part A — Documented facts',
    },
    {
      id: 'fitness_for_work',
      label: 'Capacity for their current work',
      type: 'choice',
      options: ['Fit', 'Not fit', 'Fit with adjustments'],
      instruction:
        'Your clinical judgement. This is not drafted from the chart and no suggestion is offered for it.',
      required: true,
      answerKind: 'judgment',
      section: 'Part B — Your clinical judgement',
    },
    {
      id: 'restrictions',
      label: 'Adjustments or restrictions you advise',
      type: 'textarea',
      instruction: 'Your clinical judgement. Not drafted from the chart.',
      required: false,
      answerKind: 'judgment',
      section: 'Part B — Your clinical judgement',
    },
    {
      id: 'prognosis_review',
      label: 'Date you would review capacity',
      type: 'date',
      instruction: 'Your clinical judgement. Not drafted from the chart.',
      required: false,
      answerKind: 'judgment',
      section: 'Part B — Your clinical judgement',
    },
  ],
};

/**
 * Synthetic records for the walkthrough.
 *
 * Two notes and a chart, written so that every case above actually arises. The
 * March note and the May note disagree about metformin on purpose, and neither
 * gives an onset date — the patient says "a few months", which is the whole
 * point of the `symptom_onset` field.
 *
 * No real patient. No real clinician. No real clinic.
 */
export const DEMO_SOURCE_RECORDS = [
  {
    id: 'demo-note-march',
    kind: 'note' as const,
    label: 'Review — fatigue and thirst',
    sourceDate: '2026-03-12T09:00:00.000Z',
    version: 2,
    signed: true,
    content: `Subjective:
She has been more tired than usual and drinking a lot. Says this has been going on for a few months, she cannot put a date on it. Reports that by the afternoon she struggles to concentrate and has had to sit down during her shifts.

Objective:
BMI 31. Fasting glucose 8.4 mmol/L on 10 March.

Assessment:
Type 2 diabetes mellitus, newly diagnosed.

Plan:
Start metformin 500 mg twice daily with food. Dietitian referral discussed and she is keen. Review in eight weeks.`,
  },
  {
    id: 'demo-note-may',
    kind: 'note' as const,
    label: 'Eight-week review',
    sourceDate: '2026-05-07T09:00:00.000Z',
    version: 1,
    signed: false,
    content: `Subjective:
Tolerating treatment. Some loose stools early on which have settled.

Assessment:
Type 2 diabetes mellitus. Glycaemic control improving.

Plan:
Metformin increased to 850 mg twice daily. Dietitian appointment has not yet come through. Review in three months.`,
  },
  {
    id: 'demo-chart',
    kind: 'chart' as const,
    label: 'Structured chart',
    sourceDate: '2026-05-07T09:00:00.000Z',
    version: null,
    signed: false,
    content: `Date of birth: 1979-06-02
Recorded allergies: penicillin — rash
Medication list as last recorded: metformin 850 mg twice daily, ramipril 5 mg once daily
Recorded history: type 2 diabetes mellitus, hypertension`,
  },
];

/** Shown wherever the demo template appears, so nobody mistakes it for real paperwork. */
export const DEMO_TEMPLATE_CAPTION =
  'A fictional form and an invented patient, for trying the workflow. It is not a real capacity form, no such scheme exists, and nothing produced from it should be sent anywhere.';
