// Structured clinical note templates for Behavioral Health & Psychiatric Consult workflows.
// Each template renders to plain-text sections that populate patient_notes fields
// (chief_complaint, notes, diagnosis, treatment_plan) or fill consult textareas.

export type BhNoteCategory = "bh" | "psych-consult" | "cocm";

export interface BhNoteTemplate {
  id: string;
  category: BhNoteCategory;
  name: string;
  description: string;
  chiefComplaint?: string;
  subjective: string;
  objective: string;
  assessment: string;
  plan: string;
  // Psych consult-specific: pre-filled draft for the three textareas
  consultRecommendation?: string;
  consultMedication?: string;
  consultFollowUp?: string;
}

export const BH_NOTE_TEMPLATES: BhNoteTemplate[] = [
  {
    id: "bh-initial-assessment",
    category: "bh",
    name: "Initial BH Assessment",
    description: "Comprehensive behavioral health intake — history, screeners, safety, formulation.",
    chiefComplaint: "Initial behavioral health assessment",
    subjective: `HPI: Patient presents with [depressed mood / anxiety / other] for the past [duration].
Symptoms: sleep [ ], appetite [ ], energy [ ], concentration [ ], anhedonia [ ], guilt [ ].
Prior BH history: [prior episodes / hospitalizations / therapy / medication trials].
Substance use: [tobacco/alcohol/cannabis/other — quantity, frequency].
Trauma / abuse history: [screened; details as appropriate].
Family psych history: [ ].
Psychosocial: living situation, employment, supports, stressors.`,
    objective: `Screeners administered: PHQ-9 [score] · GAD-7 [score] · AUDIT-C [score].
MSE: Appearance [ ]; Behavior [ ]; Speech [ ]; Mood [ ]; Affect [ ]; Thought process [linear/goal-directed]; Thought content [no SI/HI/AH/VH]; Insight/Judgment [ ]; Cognition grossly intact.
Safety: Denies current SI/HI, plan, intent, or access to means. C-SSRS: [level].`,
    assessment: `1. [Primary documented diagnosis and any suggested OHIP diagnostic code for physician confirmation]
2. [Comorbid conditions]
Case formulation: biological [ ], psychological [ ], social [ ] contributors. Severity: mild/moderate/severe. Functional impairment: [work/school/relationships].`,
    plan: `1. Enroll in CoCM registry; assign BH care manager.
2. Start [SSRI — sertraline 50 mg PO daily] pending shared decision-making; discuss risks/benefits, black-box warning, 4–6 wk expected response.
3. Refer to therapy: [CBT / IPT / BA]. Weekly x 8 sessions.
4. Safety plan reviewed and provided; 988 crisis line; ED for emergencies.
5. Repeat PHQ-9/GAD-7 in 2 weeks; treatment-to-target: 50% reduction by wk 10, remission by wk 20.
6. Psychiatric consultant review if not improving at 8–10 wk.
7. Follow-up: 2 weeks.`,
  },
  {
    id: "bh-follow-up",
    category: "bh",
    name: "BH Follow-Up Visit",
    description: "Interval visit — treatment response, adherence, side effects, plan adjustments.",
    chiefComplaint: "Behavioral health follow-up",
    subjective: `Interval history since last visit ([date]): mood [improved/same/worse], sleep [ ], energy [ ], anhedonia [ ], anxiety [ ].
Medication adherence: [%]. Side effects: [none / GI / sexual / sedation / other].
Therapy attendance: [X of Y sessions]. Skills used: [ ].
Substance use: [ ]. Stressors / life events: [ ].
Safety: denies SI/HI, plan, intent.`,
    objective: `PHQ-9: [current] (baseline [ ], last visit [ ]). GAD-7: [current] (baseline [ ]).
MSE: Mood [ ]; Affect [ ]; Thought process linear; No SI/HI/psychosis. C-SSRS: [level].`,
    assessment: `1. [Diagnosis] — [partial response / minimal response / remission / relapse].
Percent change from baseline PHQ-9: [%]. Weeks in treatment: [ ].
Meeting treatment-to-target milestone: [yes/no].`,
    plan: `1. [Continue current dose / titrate / augment / switch] — rationale.
2. Continue therapy; reinforce [BA / cognitive restructuring / exposure].
3. Repeat PHQ-9/GAD-7 in [2/4] weeks.
4. Escalate to psychiatric consultant if no improvement by wk [ ].
5. Safety plan reviewed.
6. Follow-up: [interval].`,
  },
  {
    id: "cocm-registry-review",
    category: "cocm",
    name: "CoCM Registry Review",
    description: "Weekly systematic caseload review with psychiatric consultant.",
    chiefComplaint: "Collaborative Care registry review",
    subjective: `Caseload review with psychiatric consultant [name], [date].
Patients discussed: [count]. Focus on patients not improving (≥8 wk without 50% PHQ-9 reduction) and new enrollees.
Care manager contact this week: [minutes logged].`,
    objective: `Registry metrics reviewed: baseline vs current PHQ-9/GAD-7, weeks in treatment, engagement (contacts in last 30 days), medication trial history.`,
    assessment: `Patients meeting treatment-to-target: [n]. Not improving requiring change: [n]. New enrollees: [n]. Ready for graduation/relapse-prevention plan: [n].`,
    plan: `Per-patient recommendations documented in individual charts.
Aggregate: [medication changes / augmentations / therapy referrals / step-up to specialty care].
Next registry review: [date]. Total consultation time: [minutes] (bill 99492/99493/99494 per patient).`,
  },
  {
    id: "psych-consult-recommendation",
    category: "psych-consult",
    name: "Psychiatric Consultant Recommendation",
    description: "Indirect (curbside) psychiatric consultation note for CoCM caseload.",
    chiefComplaint: "Psychiatric consultation — treatment recommendation",
    subjective: `Case reviewed with primary care team and BH care manager. Patient not seen directly.
Presenting concern: [inadequate response / medication question / diagnostic clarification / safety].
Diagnosis under consideration: [ ]. Current medications: [ ]. Prior trials: [ ].
Screener trajectory: baseline PHQ-9 [ ] → current [ ] over [ ] weeks. GAD-7: [ ] → [ ].`,
    objective: `Reviewed: PCP notes, care manager progress notes, screener trends, medication list, allergies, relevant labs (TSH, CMP, CBC), substance use screens.`,
    assessment: `Working diagnosis: [ ]. Contributors to inadequate response: [adherence / dose / duration / diagnostic mismatch / comorbid substance use / psychosocial].`,
    plan: `Recommendations to primary care team:
1. Medication: [titrate sertraline to 100 mg / augment with bupropion XL 150 mg / switch to venlafaxine XR — starting dose and taper plan].
2. Monitor: [side effects, BP for SNRI, activation, suicidality — especially first 4 wk].
3. Therapy: [ensure evidence-based modality; consider intensity increase].
4. Labs: [TSH, B12, RPR as indicated].
5. Escalate to specialty psychiatry if [no response at wk X / safety concerns / diagnostic uncertainty].
6. Re-review in [2–4 weeks].
This is an indirect consultation; recommendations are advisory. Prescribing decisions remain with the treating PCP.`,
    consultRecommendation:
      "Reviewed case with BH care manager. Recommend titrating current SSRI to therapeutic dose; if no ≥50% PHQ-9 reduction in 4 weeks, augment vs switch per plan below. Re-review in 2–4 weeks.",
    consultMedication:
      "Titrate sertraline 50 → 100 mg PO daily x 2 weeks, then 150 mg if tolerated. Monitor activation, GI side effects, sexual side effects, suicidality in first 4 wk. Avoid concurrent tramadol/triptans (serotonin syndrome).",
    consultFollowUp:
      "Care manager to contact patient within 1 week to confirm titration and screen for side effects. Repeat PHQ-9/GAD-7 at 2 and 4 weeks. Re-present to consultant if PHQ-9 not down ≥50% by week 8.",
  },
  {
    id: "psych-consult-medication-review",
    category: "psych-consult",
    name: "Medication Optimization Consult",
    description: "Focused review of psychotropic regimen — dose, interactions, cross-taper.",
    chiefComplaint: "Psychotropic medication review",
    subjective: `Current regimen: [drug, dose, duration, adherence].
Concerns: [side effects / partial response / drug interaction / pregnancy planning / metabolic].
Prior trials with outcomes: [ ].`,
    objective: `Reviewed: medication list, allergies, PGx results (if available), recent labs (metabolic panel, LFT, TSH, lipid, HbA1c, prolactin if applicable), ECG (if QTc-relevant).`,
    assessment: `[Suboptimal dose / drug-drug interaction / metabolic side effect / partial response] — driver of current issue identified.`,
    plan: `1. [Increase to therapeutic dose / discontinue offending agent / cross-taper as follows].
2. Cross-taper (if switching): [detailed schedule over 2–4 weeks].
3. Monitoring: [labs, weight, BP, symptom scales at wk 2 and 4].
4. Patient education: side-effect timeline, when to call.
5. Re-review in [ ] weeks.`,
    consultRecommendation:
      "Current regimen is subtherapeutic / has significant interaction. Recommend dose optimization or cross-taper per plan; monitor closely for 4 weeks.",
    consultMedication:
      "Cross-taper: reduce [current med] by 50% x 1 week, then discontinue. Overlap with [new med] starting day 8 at low dose, titrating weekly. Watch for discontinuation symptoms (dizziness, flu-like, brain zaps) and serotonin syndrome during overlap.",
    consultFollowUp:
      "BH care manager to contact at day 7, 14, and 28 to assess tolerability and symptoms. Repeat PHQ-9/GAD-7 at 4 weeks. Labs at 4 weeks if applicable.",
  },
  {
    id: "bh-safety-assessment",
    category: "bh",
    name: "Safety / Suicide Risk Assessment",
    description: "Structured C-SSRS-based assessment and safety planning encounter.",
    chiefComplaint: "Suicide risk assessment and safety planning",
    subjective: `Trigger for assessment: [screener positive / patient disclosure / collateral report].
C-SSRS: Ideation [1–5]; Intensity [frequency, duration, controllability, deterrents, reasons]; Behavior [past 3 mo / lifetime].
Access to means: firearms [ ], medications [ ], other.
Protective factors: reasons for living, supports, treatment engagement, faith, dependents.`,
    objective: `MSE: Mood [ ]; Affect congruent; Thought process linear; Thought content: [SI passive/active, plan, intent, means]. No psychosis. Insight/judgment [ ].`,
    assessment: `Suicide risk level: [low / moderate / high] based on C-SSRS + clinical judgment.
Acute risk factors: [ ]. Chronic risk factors: [ ]. Modifiable factors: [ ].`,
    plan: `1. Stanley-Brown Safety Plan completed and provided (warning signs, coping, distractions, supports, professionals, means restriction).
2. Means restriction counseling: [firearm storage / lethal-means counseling / medication lockup] — collateral involved.
3. [Outpatient with intensified follow-up / mobile crisis / voluntary hospitalization / involuntary hold if imminent].
4. Increase contact frequency: [twice weekly x 2 wk].
5. 988 Suicide & Crisis Lifeline reviewed. Text HOME to 741741.
6. Warm handoff to [crisis team / ED] if indicated.
7. Follow-up: [24–72 hours].`,
  },
];

export function renderNoteBody(t: BhNoteTemplate): string {
  return [
    `SUBJECTIVE:\n${t.subjective}`,
    `OBJECTIVE:\n${t.objective}`,
    `ASSESSMENT:\n${t.assessment}`,
    `PLAN:\n${t.plan}`,
  ].join("\n\n");
}
