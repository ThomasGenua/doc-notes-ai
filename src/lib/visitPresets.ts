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
