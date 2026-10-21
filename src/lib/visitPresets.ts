import type { TemplateSection } from './noteTemplate';

export interface VisitPreset {
  id: string;
  name: string;
  description: string;
  sections: TemplateSection[];
  optionalSections: TemplateSection[];
  example: string;
}

// These are documentation prompts, not care protocols or pre-filled findings.
// No example text is sent to generation or saved in a patient's chart.
const section = (heading: string, instruction: string): TemplateSection => ({
  heading, instruction: `${instruction} Use only documented information; do not infer normal findings, negatives, consent, or actions.`,
});

export const VISIT_PRESETS: VisitPreset[] = [
  {
    id: 'chronic-disease', name: 'Chronic disease follow-up',
    description: 'Organize ongoing problems, treatment experience, and documented next steps.',
    sections: [section('Interval history', 'Summarize interval changes by condition.'), section('Medication review', 'Record reported use, changes, and concerns.'), section('Objective', 'Include measurements and results actually provided.'), section('Assessment', 'Separate each discussed condition and its documented status.'), section('Plan', 'Preserve agreed actions, monitoring, and follow-up timing.')],
    optionalSections: [section('Patient goals', 'Record goals and barriers in the patient’s own terms.'), section('Coordination', 'Record responsibilities and communications discussed.')],
    example: 'Fictional structure example only:\nInterval history: Patient reports difficulty fitting the current routine around shift work.\nPlan: Clinician and patient discussed a follow-up appointment. No date was provided.',
  },
  {
    id: 'acute', name: 'Acute visit',
    description: 'Focus on the presenting problem, findings and the safety-net advice given.',
    sections: [section('Presenting complaint', 'Record the problem in the patient’s words, with onset and duration as stated.'), section('History', 'Summarize the history of the presenting problem and relevant background as discussed.'), section('Examination', 'Include only examination findings and measurements actually stated; preserve units.'), section('Assessment', 'Record the clinician’s assessment, including uncertainty, only as stated.'), section('Plan', 'Record treatment, tests and follow-up agreed; preserve medication names and exact doses.'), section('Return precautions', 'Record only the safety-net advice actually given.')],
    optionalSections: [section('Work or school note', 'Record whether a note was requested or provided, as stated.')],
    example: 'Fictional structure example only:\nPresenting complaint: Patient reports a sore throat for two days.\nReturn precautions: Record only the advice actually given; do not add standard warning signs.',
  },
  {
    id: 'periodic-health', name: 'Periodic health review',
    description: 'Separate the interval history, preventive care discussed and documented plans.',
    sections: [section('Reason for visit', 'Record the stated purpose and any concerns raised.'), section('Interval history', 'Summarize changes since the last review as reported.'), section('Medications and allergies', 'Record reported medications and allergies as stated; do not reconcile them.'), section('Preventive care discussed', 'Record screening, immunizations and counselling actually discussed, with decisions as stated; do not add recommendations or due dates.'), section('Examination', 'Include only examination findings and measurements actually stated; preserve units.'), section('Assessment', 'Record the clinician’s assessment.'), section('Plan', 'Record agreed actions, referrals, requisitions and follow-up timing.')],
    optionalSections: [section('Lifestyle', 'Record smoking, alcohol, substance use, activity and diet only when discussed.'), section('Patient questions', 'Summarize questions asked and the answers given.')],
    example: 'Fictional structure example only:\nPreventive care discussed: Patient asked about colorectal screening; the decision recorded was to discuss options at the next visit.\nExamination: Not documented in this example; do not add normal findings.',
  },
  {
    id: 'mental-health', name: 'Mental health visit',
    description: 'Keep reported symptoms, observations, and documented safety discussions distinct.',
    sections: [section('Subjective', 'Summarize reported symptoms, function, and context.'), section('Observations', 'Document only observations explicitly made by the clinician.'), section('Assessment', 'Record the clinician’s assessment and uncertainty.'), section('Plan', 'Record agreed actions and follow-up.')],
    optionalSections: [section('Safety discussion', 'Record the exact safety assessment and advice discussed; never add a denial or a risk rating.'), section('Supports', 'Record supports and resources actually discussed.')],
    example: 'Fictional structure example only:\nSubjective: Patient reports that work stress has affected sleep.\nObservations: Not documented in this example.\nSafety discussion: Do not populate a safety assessment unless it was performed and documented.',
  },
  {
    id: 'pediatrics', name: 'Pediatric visit',
    description: 'Distinguish the child’s account from caregiver reports.',
    sections: [section('History and source', 'Attribute information to the child or caregiver when stated.'), section('Objective', 'Include only supplied examination findings and measurements; preserve units.'), section('Assessment', 'Record the clinician’s assessment.'), section('Plan', 'Record documented advice, decisions, and follow-up.')],
    optionalSections: [section('Growth and development', 'Record only growth or developmental information supplied; do not calculate percentiles.'), section('Caregiver questions', 'Summarize questions and responses actually discussed.')],
    example: 'Fictional structure example only:\nHistory and source: Caregiver reports a change in the child’s bedtime routine.\nPlan: Record only the advice actually discussed; do not add a standard pediatric checklist.',
  },
  {
    id: 'well-baby', name: 'Well-baby visit',
    description: 'Keep caregiver reports, measurements and anticipatory guidance distinct.',
    sections: [section('Caregiver concerns', 'Record concerns raised by the caregiver, attributed to them.'), section('Feeding and sleep', 'Record reported feeding, output and sleep as stated.'), section('Growth', 'Record weight, length and head circumference only as measured and stated, with units; do not calculate percentiles.'), section('Development', 'Record milestones only as observed or reported, attributed to their source; do not infer milestones that were not discussed.'), section('Examination', 'Include only examination findings actually stated.'), section('Immunizations', 'Record vaccines given or deferred only as documented, with any stated reason.'), section('Anticipatory guidance', 'Record only the guidance actually given.'), section('Plan', 'Record follow-up timing and actions agreed.')],
    optionalSections: [section('Family and social context', 'Record family, housing or support context only as discussed.')],
    example: 'Fictional structure example only:\nGrowth: Record the measured weight and its units exactly; do not add a percentile.\nAnticipatory guidance: Record only the topics actually discussed; do not add a standard checklist.',
  },
  {
    id: 'prenatal', name: 'Prenatal visit',
    description: 'Record gestation, interval symptoms, measurements and plans as documented.',
    sections: [section('Gestation', 'Record gestational age and dating method only as stated; do not calculate dates.'), section('Interval symptoms', 'Record reported symptoms and concerns, including fetal movement, bleeding or pain, only as discussed; never add denials.'), section('Measurements', 'Record blood pressure, weight, fundal height and fetal heart rate only as measured and stated, with units.'), section('Investigations', 'Record tests and results reviewed or ordered, as stated.'), section('Assessment', 'Record the clinician’s assessment.'), section('Plan', 'Record agreed actions, referrals and the timing of the next visit.')],
    optionalSections: [section('Counselling', 'Record counselling topics actually discussed and decisions made.'), section('Birth planning', 'Record birth preferences or plans only as discussed.')],
    example: 'Fictional structure example only:\nGestation: Use the gestational age stated in the visit; do not compute it from a date.\nInterval symptoms: Record only what was asked and answered; a symptom not discussed is not a negative.',
  },
  {
    id: 'procedure', name: 'Procedure note',
    description: 'Document the performed procedure without assuming consent, technique, or outcome.',
    sections: [section('Indication', 'Record the stated reason and procedure site.'), section('Consent discussion', 'Record only the consent discussion actually documented; missing consent is not implied consent.'), section('Procedure', 'Preserve documented technique, site, laterality, materials, and medications with exact doses.'), section('Outcome', 'Record only the observed outcome and complications explicitly stated.'), section('Aftercare', 'Record instructions, precautions, and follow-up actually given.')],
    optionalSections: [section('Specimens', 'Record specimens, labels, and destination if documented.'), section('Assistance', 'Record personnel and roles only if supplied.')],
    example: 'Fictional structure example only:\nIndication: Use the clinician’s documented indication.\nConsent discussion: Not documented in this example.\nOutcome: Do not insert “tolerated well” or “no complications” without supporting documentation.',
  },
  {
    id: 'telephone', name: 'Telephone / virtual follow-up',
    description: 'Make remote-visit limitations and reported information clear.',
    sections: [section('Visit context', 'Record modality and participants only when supplied; do not infer identity verification or consent.'), section('Subjective', 'Attribute symptoms and home measurements to their source.'), section('Assessment', 'Record assessment and any limitations explicitly discussed; do not invent an examination.'), section('Plan', 'Record advice, next steps, and follow-up timing discussed.')],
    optionalSections: [section('Remote assessment limitations', 'Record limitations explicitly identified.'), section('Escalation advice', 'Record only safety-net advice actually given.')],
    example: 'Fictional structure example only:\nVisit context: Telephone follow-up.\nSubjective: Patient reports a home measurement; preserve the reported value and units if provided.\nAssessment: Do not substitute a normal physical examination.',
  },
];

export function presetSections(preset: VisitPreset, selectedOptionalHeadings: readonly string[]): TemplateSection[] {
  return [...preset.sections, ...preset.optionalSections.filter(s => selectedOptionalHeadings.includes(s.heading))]
    .map(s => ({ ...s }));
}
