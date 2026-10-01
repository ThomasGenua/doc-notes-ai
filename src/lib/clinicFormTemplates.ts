import type { FormTemplate } from '@/lib/formTemplate';

/**
 * Clinic-authored samples a clinician can copy into their own templates.
 * They are not government, insurer, or employer forms.
 */
export const CLINIC_SAMPLE_FORMS: FormTemplate[] = [
  {
    id: 'clinic-visit-summary',
    name: 'Clinic visit summary for another provider',
    description: 'A clinic-authored summary. Not an official government or insurer form.',
    version: 1,
    fields: [
      { id: 'seen_on', label: 'Date seen', type: 'date', required: true, answerKind: 'factual', section: 'Visit', instruction: 'The calendar date of the visit, if a record states it.' },
      { id: 'reason', label: 'Reason for the visit', type: 'textarea', required: true, answerKind: 'factual', section: 'Visit', instruction: 'Why the patient was seen, in the words the record uses.' },
      { id: 'medications', label: 'Medications as last recorded', type: 'textarea', required: false, answerKind: 'factual', section: 'Chart', instruction: 'The medication list as last recorded. Do not reconcile it.' },
      { id: 'allergies', label: 'Allergies as recorded', type: 'textarea', required: false, answerKind: 'factual', section: 'Chart', instruction: 'Allergies recorded on the chart. An empty list is not a statement of no known allergies.' },
      { id: 'patient_words', label: 'What the patient reported', type: 'textarea', required: false, answerKind: 'factual', section: 'Account', instruction: 'Keep patient-reported statements attributed to the patient.' },
      { id: 'comments', label: 'Clinician comments', type: 'textarea', required: false, answerKind: 'judgment', section: 'Clinician', instruction: 'Your own comments. Leave this blank unless you write it.' },
    ],
  },
  {
    id: 'clinic-activity-note',
    name: 'Clinic activity limitation note',
    description: 'A clinic-authored note about activity. Not an official workplace, school, or insurer form.',
    version: 1,
    fields: [
      { id: 'seen_on', label: 'Date seen', type: 'date', required: true, answerKind: 'factual', section: 'Visit', instruction: 'The calendar date of the visit, if a record states it.' },
      { id: 'activity', label: 'Activity this note is about', type: 'choice', required: true, answerKind: 'judgment', section: 'Activity', options: ['Work', 'School', 'Other'], instruction: 'Choose the activity. The chart does not decide this.' },
      { id: 'limits', label: 'Limitations you are stating', type: 'textarea', required: false, answerKind: 'judgment', section: 'Activity', instruction: 'Only limitations you are prepared to state. Leave blank if you are not.' },
      { id: 'until', label: 'Review or end date', type: 'date', required: false, answerKind: 'judgment', section: 'Activity', instruction: 'A date you choose. Do not calculate one from the chart.' },
      { id: 'weight', label: 'A measurement you are including', type: 'number', required: false, answerKind: 'factual', unit: 'kg', section: 'Optional measurement', instruction: 'Include a measured value only when the record states the number and unit. Otherwise leave blank.' },
    ],
  },
];
