import type { GuidanceFinding, GuidanceTopic } from './canadianGuidanceCatalog';

// Original, narrowly scoped editorial candidates. No signed releases are bundled.
// Each quotation is from licensed article text, not a third-party figure or tool.
const doi = (id: string) => 'https://doi.org/' + id;
function candidate(id: string, question: string, population: string, excludes: string, uncertainty: string,
  source: Omit<GuidanceFinding, 'updated' | 'licence'>, patientCard?: GuidanceTopic['patientCard']): GuidanceTopic {
  return { id, question, aliases: [], editorialScope: { population, excludes }, uncertainty,
    findings: [{ ...source, updated: null, licence: 'CC BY 4.0' }], differences: null, withdrawn: false,
    ...(patientCard ? { patientCard } : {}) };
}
const preferences = doi('10.1186/s13643-024-02539-8');
const food = doi('10.1186/s13223-024-00937-0');
export const bedsideCandidates: readonly GuidanceTopic[] = [
  candidate('on-colon-surveillance', 'When is the first surveillance colonoscopy after curative surgery for stage I–III colon cancer?',
    'Adults up to age 75 after curative stage I–III colon surgery, with a complete colonoscopy during initial assessment.',
    'Rectal or stage IV cancer, hereditary cancer syndromes, inflammatory bowel disease, incomplete initial colonoscopy, new symptoms, or a different oncology plan.',
    'This is surveillance after treatment, not the Ontario screening program. Subsequent timing depends on the findings.',
    { title: 'An Evidence-Based Guideline for Surveillance of Patients after Curative Treatment for Colon and Rectal Cancer',
      authors: 'Erin Kennedy et al.', jurisdiction: 'Ontario', url: doi('10.3390/curroncol29020062'), published: '2022-01-30',
      locator: 'Recommendations for stage I–III colon cancer · surveillance colonoscopy; qualifying statements',
      summary: 'The Ontario guideline places the first surveillance colonoscopy at one year after surgery in this population. Confirm the original colonoscopy and oncology follow-up plan.',
      passage: 'Surveillance colonoscopy should be performed one year after the initial surgery.' }),
  candidate('on-colorectal-shared-care', 'Who coordinates follow-up after curative colorectal cancer treatment in Ontario?',
    'Adult colorectal cancer survivors after primary curative treatment, without evidence of disease.',
    'Active cancer, new symptoms requiring assessment, and the timing of surveillance tests.',
    'The guideline does not establish a single best way to divide visits between teams.',
    { title: 'Models of Follow-Up Care and Secondary Prevention Measures for Survivors of Colorectal Cancer: Evidence-Based Guidelines and Systematic Review',
      authors: 'Jacqueline Galica et al.', jurisdiction: 'Ontario', url: doi('10.3390/curroncol29020040'), published: '2022-01-19',
      locator: 'Section 4 · recommendation 1, models of follow-up care',
      summary: 'Agree who on the cancer and primary care teams is responsible for each part of follow-up. Give the patient a clear way to reach the appropriate team member.',
      passage: 'the patient needs to know when and how to contact each member of the team' }),
  candidate('ca-mammography-preferences', 'What trade-offs matter when discussing routine mammography in the 40s?',
    'Asymptomatic adults in their 40s at average risk discussing whether to screen.',
    'A breast symptom, previous breast cancer, high-risk surveillance or establishing Ontario program eligibility.',
    'This Canadian evidence review studied preferences. It does not predict an individual outcome or decide which option someone should choose.',
    { title: 'Patient preferences for breast cancer screening: a systematic review update to inform recommendations by the Canadian Task Force on Preventive Health Care',
      authors: 'Jennifer Pillay et al.', jurisdiction: 'Canada', url: preferences, published: '2024-05-28',
      locator: 'Abstract · results and conclusions; discussion of outcome trade-offs',
      summary: 'Ask how the person weighs a possible reduction in breast cancer deaths against false alarms, biopsies and detection of a cancer that would never cause harm. Preferences vary even among people the same age.',
      passage: 'provision of easily understandable information on the likelihood of the outcomes may be necessary to enable informed decision making' },
    { title: 'Is now the right time for a screening mammogram?', options: ['Discuss starting screening now.', 'Discuss waiting and when to revisit the choice.'],
      upside: 'Screening can find cancer earlier and may lower the chance of dying from breast cancer.',
      downside: 'A false alarm can mean more tests or a biopsy. Screening can also find a cancer that would never have caused problems.',
      unknown: 'We cannot tell in advance which outcome you would have. Waiting avoids testing now but may delay finding a cancer.',
      ask: 'Which possibility matters most to you?', sourceUrl: preferences }),
  candidate('ca-food-allergy-panel', 'Should a food allergy panel be used for foods eaten regularly without immediate symptoms?',
    'People who repeatedly eat the foods in question without an immediate reaction.',
    'A suspected reaction to a particular food, an emergency, known allergy, or planning a food challenge.',
    'A test can detect sensitization without showing that eating the food causes illness.',
    { title: 'Canadian Society of Allergy and Clinical Immunology position statement: panel testing for food allergies',
      authors: 'Abdulrahman Al Ghamdi et al.', jurisdiction: 'Canada', url: food, published: '2024-11-29',
      locator: 'Recommendations · item 2; alternatives to panel testing',
      summary: 'The Canadian position statement advises against testing foods regularly eaten without immediate allergic symptoms. Ask about specific events before considering targeted assessment.',
      passage: 'Testing should not be performed for foods that are being consumed on a regular basis without immediate symptoms consistent with IgE-mediated allergy.' },
    { title: 'Would an allergy panel help with foods you already eat?', options: ['Talk through what happens when you eat each food.', 'If a particular food caused a reaction, discuss a targeted assessment.'],
      upside: 'Your history helps narrow down which food, if any, needs looking into.',
      downside: 'A broad test can suggest an allergy to a food you eat without problems. That can lead to worry or cutting out foods unnecessarily.',
      unknown: 'A positive test alone cannot tell us whether eating the food makes you ill.',
      ask: 'Which food concerns you, and what happened when you ate it?', sourceUrl: food }),
  candidate('ca-family-penicillin', 'Does a family history alone imply a penicillin allergy in someone who has never reacted?',
    'People avoiding penicillin solely because a relative reacted, with no personal reaction history.',
    'Unknown personal history, any personal reaction, suspected anaphylaxis, severe delayed reaction, or a decision to prescribe or change an allergy record.',
    'This general distinction does not rule out an unrelated future reaction.',
    { title: 'Practical guide for evaluation and management of beta-lactam allergy: position statement from the Canadian Society of Allergy and Clinical Immunology',
      authors: 'Samira Jeimy et al.', jurisdiction: 'Canada', url: doi('10.1186/s13223-020-00494-2'), published: '2020-11-10',
      locator: 'Direct challenge without skin testing · discussion of family history without a personal reaction',
      summary: 'The Canadian position statement distinguishes a relative’s reaction from the patient’s own history. Family history alone does not raise the estimated allergy risk above baseline.',
      passage: 'there is no increased risk of beta-lactam allergy beyond baseline' }),
];

// Navigation, not licensed findings. Keep official program rules at the publisher.
const cco = 'https://www.cancercareontario.ca/en/guidelines-advice/cancer-continuum/screening/';
export const ontarioPathways = [
  {question: 'Which Ontario colorectal screening pathway covers a family history?', label: 'ColonCancerCheck — family history and risk groups', url: cco+'resources-healthcare-providers/colorectal-cancer-screening-summary'},
  {question: 'Where do I check the follow-up pathway for an abnormal FIT in Ontario?', label: 'ColonCancerCheck — abnormal FIT follow-up', url: cco+'resources-healthcare-providers/colorectal-cancer-screening-summary'},
  {question: 'Where do I check the Ontario cervical screening interval after a negative HPV test?', label: 'Ontario Cervical Screening Program — routine testing and exceptions', url: cco+'resources-healthcare-providers/cervical-screening-recommendations-summary'},
  {question: 'Who can self-refer for Ontario breast screening?', label: 'Ontario Breast Screening Program — referral and eligibility', url: cco+'breast-screening-recommendations-summary'},
  {question: 'Where can I discuss the Ontario breast screening options for ages 40–49?', label: 'Ontario Breast Screening Program — decision conversation', url: cco+'helping-people-40-49-decide-about-breast-screening'},
] as const;
