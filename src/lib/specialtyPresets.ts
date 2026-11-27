import type { TemplateSection } from './noteTemplate';
import type { VisitPreset } from './visitPresets';

// Documentation structures only — never care protocols or pre-filled findings.
const section = (heading: string, instruction: string, role?: TemplateSection['role']): TemplateSection => ({
  heading,
  instruction: `${instruction} Use only documented information; do not infer normal findings, negatives, consent, or actions.`,
  ...(role ? { role } : {}),
});

/**
 * Specialty Canadian documentation presets offered alongside the core 9 visit
 * presets in ScribeTemplateEditor. Kept in its own module so the core preset
 * inventory remains stable while expanding specialty coverage.
 */
export const SPECIALTY_VISIT_PRESETS: VisitPreset[] = [
  {
    id: 'psychiatry-consult',
    name: 'Psychiatry consultation',
    description: 'Separate psychiatric history, mental status observations, formulation and documented safety plan.',
    sections: [
      section('Referral reason', 'Record the stated reason for psychiatric consultation and referral source.', 'subjective'),
      section('History of present illness', 'Summarize symptom course, triggers, functional impact and prior treatments as reported.', 'subjective'),
      section('Mental status observations', 'Document only clinician observations explicitly stated during the interview.', 'objective'),
      section('Formulation and impression', 'Record diagnostic impressions, uncertainty and contributing factors as stated.', 'assessment'),
      section('Management plan', 'Preserve medication discussions, exact doses, psychotherapy referrals and follow-up.', 'plan'),
    ],
    optionalSections: [
      section('Risk and safety discussion', 'Record only risk factors, protective factors and safety planning explicitly discussed; never infer denials.'),
      section('Collateral history', 'Attribute collateral reports explicitly to their named source role.'),
    ],
    example: 'Fictional structure example only:\nReferral reason: Family physician requested assessment of persistent insomnia.\nRisk and safety discussion: Leave blank unless explicitly assessed.',
  },
  {
    id: 'dermatology-consult',
    name: 'Dermatology consultation',
    description: 'Capture lesion history, morphology/location as stated, impression and topical or procedural plan.',
    sections: [
      section('Presenting skin concern', 'Record onset, evolution, symptoms and prior topicals or remedies as stated.', 'subjective'),
      section('Lesion examination', 'Include only stated anatomic sites, laterality, morphology, size and dermoscopy findings.', 'objective'),
      section('Dermatologic impression', 'Record clinical impression and differential diagnosis as stated.', 'assessment'),
      section('Treatment and follow-up', 'Record exact topicals, vehicles, concentrations, biopsy/procedure plans and return precautions.', 'plan'),
    ],
    optionalSections: [
      section('Sun and exposure history', 'Include occupational, travel, product or UV exposure history only when discussed.'),
      section('Biopsy and pathology plan', 'Record site, laterality, consent discussion and result follow-up only if performed or planned.'),
    ],
    example: 'Fictional structure example only:\nLesion examination: Preserve exact laterality and measurements stated aloud; never fill unexamined skin.',
  },
  {
    id: 'orthopedic-msk',
    name: 'Orthopedic / MSK assessment',
    description: 'Preserve injury mechanism, exact laterality, range-of-motion measurements, imaging and rehab plan.',
    sections: [
      section('Mechanism and symptoms', 'Record injury mechanism, onset, mechanical symptoms, pain modifiers and functional limits.', 'subjective'),
      section('Musculoskeletal exam', 'Include only stated inspection, palpation, range of motion, strength and special tests with exact laterality.', 'objective'),
      section('Imaging reviewed', 'Summarize imaging dates, modalities and findings only as stated.', 'objective'),
      section('Assessment', 'Record working diagnosis, severity and uncertainty as stated.', 'assessment'),
      section('Rehab and intervention plan', 'Record physiotherapy, analgesia, bracing, injections, surgical discussion and return-to-activity guidance.', 'plan'),
    ],
    optionalSections: [
      section('Work and sport restrictions', 'Record only restrictions and timelines explicitly discussed.'),
    ],
    example: 'Fictional structure example only:\nMusculoskeletal exam: Always preserve stated left vs. right side; never add normal neurovascular status unless stated.',
  },
  {
    id: 'cardiology-consult',
    name: 'Cardiology / internal medicine consult',
    description: 'Structure cardiopulmonary history, hemodynamics, investigations, risk factors and medication plan.',
    sections: [
      section('Cardiopulmonary history', 'Record chest discomfort, dyspnea, palpitations, syncope and exertional tolerance as reported.', 'subjective'),
      section('Cardiovascular risk factors', 'Include only risk factors and relevant medical history explicitly discussed.', 'subjective'),
      section('Examination and vitals', 'Record stated vitals, volume status and cardiac/respiratory exam findings with exact units.', 'objective'),
      section('Investigations reviewed', 'Record ECG, echo, Holter, stress test or lab results only as stated.', 'objective'),
      section('Impression', 'Record clinical assessment and diagnostic uncertainty as stated.', 'assessment'),
      section('Management plan', 'Record medication starts, stops, exact doses, further testing and follow-up interval.', 'plan'),
    ],
    optionalSections: [
      section('Driving and activity counselling', 'Record counselling given regarding driving or exertion only when explicitly discussed.'),
    ],
    example: 'Fictional structure example only:\nInvestigations reviewed: Quote only measurements and dates explicitly stated during the visit.',
  },
  {
    id: 'emergency-urgent',
    name: 'Emergency / urgent care',
    description: 'Fast acute structure with triage context, reassessment course, disposition and return instructions.',
    sections: [
      section('Chief complaint and HPI', 'Record presenting complaint, timing, severity and pertinent negatives explicitly discussed.', 'subjective'),
      section('Physical examination', 'Document only stated vital signs and physical exam findings with exact measurements.', 'objective'),
      section('Investigations and course', 'Record tests ordered/reviewed, treatments given in clinic and documented reassessment.', 'objective'),
      section('Impression', 'Record acute clinical impression and unresolved differential as stated.', 'assessment'),
      section('Disposition and return precautions', 'Record discharge/transfer plan, prescriptions with exact doses and return precautions actually given.', 'plan'),
    ],
    optionalSections: [
      section('Consultation and handoff', 'Record specialist discussions or transfer communications only as documented.'),
    ],
    example: 'Fictional structure example only:\nDisposition and return precautions: Record only the specific red flags told to the patient.',
  },
  {
    id: 'gynecology-consult',
    name: 'Gynecology consultation',
    description: 'Organize gynecologic history, screening/contraception discussions, exam findings and follow-up.',
    sections: [
      section('Presenting concern', 'Record bleeding, pain, menopausal or pelvic concerns as reported.', 'subjective'),
      section('Gynecologic and obstetric history', 'Include menstrual, obstetric, screening and contraception history only as stated.', 'subjective'),
      section('Examination and results', 'Document only stated exam findings, chaperone notes if mentioned, and reviewed imaging/labs.', 'objective'),
      section('Assessment', 'Record clinician assessment and diagnostic uncertainty as stated.', 'assessment'),
      section('Plan', 'Record agreed investigations, therapies with exact doses, referrals and follow-up.', 'plan'),
    ],
    optionalSections: [
      section('Counselling and options discussed', 'Record treatment options, risks and patient preferences actually discussed.'),
    ],
    example: 'Fictional structure example only:\nExamination and results: Do not document an examination unless explicitly performed and stated.',
  },
];
