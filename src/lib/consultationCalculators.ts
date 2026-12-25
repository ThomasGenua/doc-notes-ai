import { parseCalendarDate } from './calendarDate';

export type CalculatorCategory =
  | 'anthropometrics_renal'
  | 'cardiovascular'
  | 'thromboembolism_respiratory'
  | 'mental_health'
  | 'hepatic_electrolytes'
  | 'acute_critical'
  | 'dosing_conversions';

export const CALCULATOR_CATEGORY_LABELS: Record<'all' | CalculatorCategory, string> = {
  all: 'All calculators',
  anthropometrics_renal: 'Anthropometrics & renal',
  cardiovascular: 'Cardiology & lipids',
  thromboembolism_respiratory: 'Pulmonary & VTE',
  mental_health: 'Mental health & sleep',
  hepatic_electrolytes: 'Hepatic & electrolytes',
  acute_critical: 'Acute & critical care',
  dosing_conversions: 'Dosing & conversions',
};

export const consultationEquations = {
  bmi: {
    label: 'Adult body mass index (BMI)',
    category: 'anthropometrics_renal' as CalculatorCategory,
    source: 'CDC · BMI formula',
    url: 'https://www.cdc.gov/growth-chart-training/hcp/using-bmi/calculating-bmi.html',
    caution: 'Adult measurement only. BMI alone does not determine a diagnosis or individual health risk.',
  },
  bsa: {
    label: 'Body surface area (Mosteller)',
    category: 'anthropometrics_renal' as CalculatorCategory,
    source: 'Mosteller · original publication (1987)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/3657876/',
    caution: 'A body surface area estimate only. No medicine dose is calculated.',
  },
  egfr: {
    label: 'Adult eGFR (2021 CKD-EPI creatinine)',
    category: 'anthropometrics_renal' as CalculatorCategory,
    source: 'NIDDK · 2021 CKD-EPI equation',
    url: 'https://www.niddk.nih.gov/research-funding/research-programs/kidney-clinical-research-epidemiology/laboratory/glomerular-filtration-rate-equations/adults',
    caution: 'Adults with stable serum creatinine only. Do not use for acute changes or pregnancy, or as a stand-alone diagnosis or dosing decision.',
  },
  crcl: {
    label: 'Creatinine clearance (Cockcroft-Gault)',
    category: 'anthropometrics_renal' as CalculatorCategory,
    source: 'Cockcroft & Gault (1976)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/1244564/',
    caution: 'Estimate for stable adult renal function. Verify whether actual, ideal or adjusted body weight applies to the specific drug monograph.',
  },
  map: {
    label: 'Mean arterial pressure (MAP)',
    category: 'cardiovascular' as CalculatorCategory,
    source: 'Standard hemodynamic formula',
    url: 'https://www.ncbi.nlm.nih.gov/books/NBK538226/',
    caution: 'Calculated from systolic and diastolic blood pressure only; interpret alongside clinical perfusion.',
  },
  chads2vasc: {
    label: 'CHA₂DS₂-VASc score (AF stroke risk)',
    category: 'cardiovascular' as CalculatorCategory,
    source: 'Lip et al. (2010) · CCS AF guidance',
    url: 'https://pubmed.ncbi.nlm.nih.gov/19762550/',
    caution: 'Risk stratification score only; anticoagulation decisions require reviewing Canadian Cardiovascular Society criteria and bleeding risk.',
  },
  hasbled: {
    label: 'HAS-BLED score (bleeding risk)',
    category: 'cardiovascular' as CalculatorCategory,
    source: 'Pisters et al. (2010)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/20299623/',
    caution: 'Identifies modifiable bleeding risk factors; a high score alone is generally not a stand-alone contraindication to anticoagulation.',
  },
  heart: {
    label: 'HEART score (chest pain)',
    category: 'cardiovascular' as CalculatorCategory,
    source: 'Six et al. (2008)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/18575179/',
    caution: 'Adjunct for adult non-traumatic chest pain only; never replaces clinical judgment or acute coronary workup.',
  },
  framingham: {
    label: 'Framingham 10-year CVD risk (CCS)',
    category: 'cardiovascular' as CalculatorCategory,
    source: 'D’Agostino et al. (2008) · CCS Lipids',
    url: 'https://pubmed.ncbi.nlm.nih.gov/18212285/',
    caution: 'Primary prevention estimate for adults 30–74 without established CVD. Confirm CCS modifiers (e.g., family history, Lp(a), CKD).',
  },
  wells_dvt: {
    label: 'Wells score for DVT',
    category: 'thromboembolism_respiratory' as CalculatorCategory,
    source: 'Wells et al. (2003)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/14507948/',
    caution: 'Pre-test probability tool only; combine with D-dimer or compression ultrasound per local diagnostic pathway.',
  },
  wells_pe: {
    label: 'Wells score for PE',
    category: 'thromboembolism_respiratory' as CalculatorCategory,
    source: 'Wells et al. (2000)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/10744147/',
    caution: 'Pre-test probability tool only; does not rule out pulmonary embolism without appropriate testing.',
  },
  perc: {
    label: 'PERC rule for PE',
    category: 'thromboembolism_respiratory' as CalculatorCategory,
    source: 'Kline et al. (2004)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/15304025/',
    caution: 'Applies ONLY when clinician gestalt pre-test probability for PE is already low (<15%).',
  },
  centor: {
    label: 'Modified Centor / McIsaac score',
    category: 'thromboembolism_respiratory' as CalculatorCategory,
    source: 'McIsaac et al. (1998)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/9475915/',
    caution: 'Estimates Group A Streptococcus pharyngitis probability to guide testing; not an automatic antibiotic order.',
  },
  curb65: {
    label: 'CURB-65 score (pneumonia severity)',
    category: 'thromboembolism_respiratory' as CalculatorCategory,
    source: 'Lim et al. (2003)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/12728155/',
    caution: 'Severity score for adult community-acquired pneumonia; site-of-care decisions also depend on oxygenation, comorbidities and social supports.',
  },
  phq9: {
    label: 'PHQ-9 (depression severity)',
    category: 'mental_health' as CalculatorCategory,
    source: 'Kroenke et al. (2001)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/11556941/',
    caution: 'Symptom severity screen, not a stand-alone diagnosis. Any non-zero response on item 9 requires direct clinical safety assessment.',
  },
  gad7: {
    label: 'GAD-7 (anxiety severity)',
    category: 'mental_health' as CalculatorCategory,
    source: 'Spitzer et al. (2006)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/16717171/',
    caution: 'Anxiety symptom screen only; diagnosis requires full clinical interview.',
  },
  auditc: {
    label: 'AUDIT-C (alcohol screening)',
    category: 'mental_health' as CalculatorCategory,
    source: 'Bush et al. (1998)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/9738608/',
    caution: 'Brief alcohol consumption screen only; positive screens warrant further clinical assessment.',
  },
  meld_na: {
    label: 'MELD-Na score (liver disease)',
    category: 'hepatic_electrolytes' as CalculatorCategory,
    source: 'OPTN / UNOS (2016)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/26700405/',
    caution: 'Prognostic score for adults with chronic liver disease; values are clamped per OPTN rules.',
  },
  child_pugh: {
    label: 'Child-Pugh score (cirrhosis)',
    category: 'hepatic_electrolytes' as CalculatorCategory,
    source: 'Pugh et al. (1973)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/4541913/',
    caution: 'Estimates cirrhosis severity (Class A/B/C); confirm clinical grading of ascites and encephalopathy.',
  },
  corrected_ca: {
    label: 'Albumin-corrected calcium (Payne)',
    category: 'hepatic_electrolytes' as CalculatorCategory,
    source: 'Payne et al. (1973)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/4758544/',
    caution: 'Estimate only; measure ionized calcium directly in acid-base disturbances or critical illness.',
  },
  anion_gap: {
    label: 'Serum anion gap (with albumin correction)',
    category: 'hepatic_electrolytes' as CalculatorCategory,
    source: 'Figge et al. (1998)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/9824071/',
    caution: 'Interpret against your laboratory’s reference range; hypoalbuminemia lowers the unadjusted anion gap.',
  },
  steroid_equiv: {
    label: 'Systemic corticosteroid dose equivalence',
    category: 'dosing_conversions' as CalculatorCategory,
    source: 'Standard glucocorticoid potency table',
    url: 'https://www.ncbi.nlm.nih.gov/books/NBK531462/',
    caution: 'Anti-inflammatory glucocorticoid equivalence only — mineralocorticoid activity, duration of action and individual patient dosing must be verified separately.',
  },
  fib4: {
    label: 'FIB-4 index (liver fibrosis screen)',
    category: 'hepatic_electrolytes' as CalculatorCategory,
    source: 'Sterling et al. (2006)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/16729309/',
    caution: 'Non-invasive fibrosis screen for adults with MASLD or chronic liver disease; less reliable under age 35 and requires age-adjusted interpretation at ≥65 years.',
  },
  stopbang: {
    label: 'STOP-BANG score (sleep apnea screen)',
    category: 'mental_health' as CalculatorCategory,
    source: 'Chung et al. (2008)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/18431116/',
    caution: 'Obstructive sleep apnea screening questionnaire only; formal diagnosis requires polysomnography or approved home sleep apnea testing.',
  },
  osmolality: {
    label: 'Calculated serum osmolality & osmolar gap',
    category: 'hepatic_electrolytes' as CalculatorCategory,
    source: 'Standard SI formula (mmol/L)',
    url: 'https://www.ncbi.nlm.nih.gov/books/NBK544365/',
    caution: 'Uses Canadian SI units (mmol/L). An elevated osmolar gap warrants urgent assessment for toxic alcohols or other unmeasured osmoles; a normal gap does not exclude late presentation.',
  },
  corrected_na: {
    label: 'Corrected sodium in hyperglycemia',
    category: 'hepatic_electrolytes' as CalculatorCategory,
    source: 'Katz (1973) · Hillier et al. (1999)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/4763428/',
    caution: 'Estimate for hyperglycemic dilution (glucose ≥ 5.6 mmol/L); monitor serial sodium and potassium closely during insulin and fluid therapy.',
  },
  winters: {
    label: 'Winter’s formula (metabolic acidosis)',
    category: 'acute_critical' as CalculatorCategory,
    source: 'Albert et al. (1967)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/6018725/',
    caution: 'Estimates expected respiratory compensation in primary metabolic acidosis (HCO₃ ≤ 24 mmol/L); interpret alongside blood gas pH and clinical ventilation.',
  },
  qsofa: {
    label: 'qSOFA score (bedside sepsis screen)',
    category: 'acute_critical' as CalculatorCategory,
    source: 'Seymour et al. (2016)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/26903335/',
    caution: 'Identifies patients with suspected infection at higher risk of poor outcomes; never use a low qSOFA score alone to rule out sepsis.',
  },
  gcs: {
    label: 'Glasgow Coma Scale (GCS)',
    category: 'acute_critical' as CalculatorCategory,
    source: 'Teasdale & Jennett (1974)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/4136544/',
    caution: 'Always record individual Eye, Verbal and Motor subscores alongside total GCS and note confounders such as sedation or intubation.',
  },
  ldl_friedewald: {
    label: 'LDL-C (Friedewald) & Non-HDL-C (CCS)',
    category: 'cardiovascular' as CalculatorCategory,
    source: 'Friedewald et al. (1972) · CCS Lipids',
    url: 'https://pubmed.ncbi.nlm.nih.gov/4337382/',
    caution: 'Canadian SI lipid calculation (mmol/L). Friedewald LDL-C is invalid when triglycerides exceed 4.5 mmol/L; use Non-HDL-C or ApoB per CCS dyslipidemia guidance.',
  },
  a1c_eag: {
    label: 'HbA1c to estimated average glucose (eAG)',
    category: 'dosing_conversions' as CalculatorCategory,
    source: 'Nathan et al. (2008) · Diabetes Canada',
    url: 'https://pubmed.ncbi.nlm.nih.gov/18540046/',
    caution: 'Converts HbA1c (%) to estimated average glucose (mmol/L and mg/dL); hemoglobinopathies, anemia or altered RBC turnover can make HbA1c unreliable.',
  },
  free_water_deficit: {
    label: 'Free water deficit (hypernatremia)',
    category: 'hepatic_electrolytes' as CalculatorCategory,
    source: 'Adrogué & Madias (2000)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/10816188/',
    caution: 'Estimates total free water deficit to return serum Na toward 140 mmol/L; limit correction rate in chronic hypernatremia and account for ongoing losses.',
  },
  qtc: {
    label: 'Corrected QT interval (QTc · Bazett & Fridericia)',
    category: 'cardiovascular' as CalculatorCategory,
    source: 'Bazett (1920) · Fridericia (1920)',
    url: 'https://www.ncbi.nlm.nih.gov/books/NBK549867/',
    caution: 'Fridericia is preferred over Bazett at heart rates below 60 or above 100 bpm. Confirm manual ECG QT measurement and QRS duration.',
  },
  fena: {
    label: 'Fractional excretion of sodium (FENa)',
    category: 'anthropometrics_renal' as CalculatorCategory,
    source: 'Espinel (1976)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/947260/',
    caution: 'Validated for oliguric AKI without recent diuretic use; consider FEUrea when diuretics have been administered.',
  },
  parkland: {
    label: 'Parkland burn resuscitation formula (24-hr)',
    category: 'acute_critical' as CalculatorCategory,
    source: 'Baxter & Shires (1968)',
    url: 'https://www.ncbi.nlm.nih.gov/books/NBK537190/',
    caution: 'Starting crystalloid estimate only (first half over 8 hours from time of burn); titrate strictly to urine output, hemodynamics and burn centre protocol.',
  },
  maddrey: {
    label: 'Modified Maddrey’s Discriminant Function',
    category: 'hepatic_electrolytes' as CalculatorCategory,
    source: 'Maddrey et al. (1978)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/352788/',
    caution: 'Assesses severe alcoholic hepatitis prognosis; corticosteroid decisions require screening for infection, GI bleeding and hepatology guidance.',
  },
  rpi: {
    label: 'Reticulocyte Production Index (RPI)',
    category: 'dosing_conversions' as CalculatorCategory,
    source: 'Hillman (1969)',
    url: 'https://www.ncbi.nlm.nih.gov/books/NBK542172/',
    caution: 'Adjusts reticulocyte percentage for anemia severity and marrow release maturation time; interpret with MCV, smear and iron/B12/folate studies.',
  },
  epworth: {
    label: 'Epworth Sleepiness Scale (ESS)',
    category: 'mental_health' as CalculatorCategory,
    source: 'Johns (1991)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/1798888/',
    caution: 'Subjective daytime sleepiness questionnaire; evaluate driving safety and sleep-disordered breathing clinically when elevated.',
  },
} as const;

export type ConsultEquation = keyof typeof consultationEquations;

export type SteroidAgent = 'prednisone' | 'prednisolone' | 'methylprednisolone' | 'dexamethasone' | 'hydrocortisone';

export type ConsultInputs = {
  height: string;
  weight: string;
  system: 'metric' | 'imperial';
  age: string;
  sex: '' | 'female' | 'male';
  creatinine: string;
  crUnit: 'µmol/L' | 'mg/dL';
  date: string;
  stable: boolean;
  // Hemodynamics / lipids / labs
  sbp: string;
  dbp: string;
  totalChol: string;
  hdlChol: string;
  triglycerides: string;
  bpTreated: boolean;
  smoker: boolean;
  diabetes: boolean;
  sodium: string;
  chloride: string;
  bicarbonate: string;
  glucose: string;
  glucUnit: 'mmol/L' | 'mg/dL';
  urea: string;
  measuredOsm: string;
  measuredPaco2: string;
  ast: string;
  alt: string;
  platelets: string;
  a1c: string;
  tbwFactor: '' | '0.6' | '0.5' | '0.45';
  qtMs: string;
  hrBpm: string;
  urineSodium: string;
  urineCreatinineMmol: string;
  tbsaPct: string;
  patientPt: string;
  controlPt: string;
  reticPct: string;
  hematocritPct: string;
  calcium: string;
  caUnit: 'mmol/L' | 'mg/dL';
  albumin: string;
  albUnit: 'g/L' | 'g/dL';
  bilirubin: string;
  biliUnit: 'µmol/L' | 'mg/dL';
  inr: string;
  dialysis: boolean;
  // Multi-point scores & criteria checklists
  checks: Record<string, boolean>;
  scores: Record<string, number>;
  // Steroid equivalence
  fromSteroid: SteroidAgent;
  toSteroid: SteroidAgent;
  steroidDoseMg: string;
};

export const emptyConsultInputs = (): ConsultInputs => ({
  height: '',
  weight: '',
  system: 'metric',
  age: '',
  sex: '',
  creatinine: '',
  crUnit: 'µmol/L',
  date: '',
  stable: false,
  sbp: '',
  dbp: '',
  totalChol: '',
  hdlChol: '',
  triglycerides: '',
  bpTreated: false,
  smoker: false,
  diabetes: false,
  sodium: '',
  chloride: '',
  bicarbonate: '',
  glucose: '',
  glucUnit: 'mmol/L',
  urea: '',
  measuredOsm: '',
  measuredPaco2: '',
  ast: '',
  alt: '',
  platelets: '',
  a1c: '',
  tbwFactor: '',
  qtMs: '',
  hrBpm: '',
  urineSodium: '',
  urineCreatinineMmol: '',
  tbsaPct: '',
  patientPt: '',
  controlPt: '',
  reticPct: '',
  hematocritPct: '',
  calcium: '',
  caUnit: 'mmol/L',
  albumin: '',
  albUnit: 'g/L',
  bilirubin: '',
  biliUnit: 'µmol/L',
  inr: '',
  dialysis: false,
  checks: {},
  scores: {},
  fromSteroid: 'prednisone',
  toSteroid: 'dexamethasone',
  steroidDoseMg: '',
});

const num = (s: string) => (/^\d+(?:\.\d+)?$/.test(s.trim()) ? Number(s.trim()) : NaN);

export const bmiValue = (weight: number, height: number, metric: boolean) =>
  metric ? weight / (height / 100) ** 2 : (703 * weight) / height ** 2;

export function egfr2021(mgDl: number, age: number, sex: 'female' | 'male') {
  const female = sex === 'female';
  const ratio = mgDl / (female ? 0.7 : 0.9);
  return 142 * Math.min(ratio, 1) ** (female ? -0.241 : -0.302) * Math.max(ratio, 1) ** -1.2 * 0.9938 ** age * (female ? 1.012 : 1);
}

export function cockcroftGault(mgDl: number, age: number, weightKg: number, sex: 'female' | 'male') {
  return (((140 - age) * weightKg) / (72 * mgDl)) * (sex === 'female' ? 0.85 : 1);
}

/** D'Agostino et al. 2008 general CVD 10-year risk equation (lipid model, SI mmol/L converted to mg/dL). */
export function framingham10YearPercent(params: {
  age: number;
  sex: 'female' | 'male';
  totalCholMmol: number;
  hdlMmol: number;
  sbp: number;
  bpTreated: boolean;
  smoker: boolean;
  diabetes: boolean;
}): number {
  const tcMg = params.totalCholMmol * 38.67;
  const hdlMg = params.hdlMmol * 38.67;
  const lnAge = Math.log(params.age);
  const lnTc = Math.log(tcMg);
  const lnHdl = Math.log(hdlMg);
  const lnSbp = Math.log(params.sbp);
  const smk = params.smoker ? 1 : 0;
  const dm = params.diabetes ? 1 : 0;

  if (params.sex === 'female') {
    const xb =
      2.32888 * lnAge +
      1.20904 * lnTc -
      0.70833 * lnHdl +
      (params.bpTreated ? 2.82263 : 2.76157) * lnSbp +
      0.52873 * smk +
      0.69154 * dm;
    const risk = 1 - 0.95012 ** Math.exp(xb - 26.1931);
    return Math.max(0, Math.min(99.9, risk * 100));
  }
  const xb =
    3.06117 * lnAge +
    1.1237 * lnTc -
    0.93263 * lnHdl +
    (params.bpTreated ? 1.99881 : 1.93303) * lnSbp +
    0.65451 * smk +
    0.57367 * dm;
  const risk = 1 - 0.88936 ** Math.exp(xb - 23.9802);
  return Math.max(0, Math.min(99.9, risk * 100));
}

export const STEROID_EQUIV_MG: Record<SteroidAgent, number> = {
  prednisone: 5,
  prednisolone: 5,
  methylprednisolone: 4,
  dexamethasone: 0.75,
  hydrocortisone: 20,
};

export interface ScoreCriterion {
  id: string;
  label: string;
  points: number;
}

export const CHECKLIST_CRITERIA: Partial<Record<ConsultEquation, readonly ScoreCriterion[]>> = {
  chads2vasc: [
    { id: 'chf', label: 'Congestive heart failure / LV dysfunction (+1)', points: 1 },
    { id: 'htn', label: 'Hypertension (+1)', points: 1 },
    { id: 'age75', label: 'Age ≥ 75 years (+2)', points: 2 },
    { id: 'dm', label: 'Diabetes mellitus (+1)', points: 1 },
    { id: 'stroke', label: 'Prior stroke / TIA / thromboembolism (+2)', points: 2 },
    { id: 'vasc', label: 'Vascular disease (+1)', points: 1 },
    { id: 'age65', label: 'Age 65–74 years (+1, only if not ≥75)', points: 1 },
    { id: 'female', label: 'Female sex category (+1)', points: 1 },
  ],
  hasbled: [
    { id: 'htn', label: 'Uncontrolled hypertension (SBP > 160 mmHg) (+1)', points: 1 },
    { id: 'renal', label: 'Abnormal renal function (+1)', points: 1 },
    { id: 'liver', label: 'Abnormal liver function (+1)', points: 1 },
    { id: 'stroke', label: 'Prior stroke (+1)', points: 1 },
    { id: 'bleed', label: 'Bleeding history or predisposition (+1)', points: 1 },
    { id: 'inr', label: 'Labile INR (+1)', points: 1 },
    { id: 'elderly', label: 'Age > 65 years (+1)', points: 1 },
    { id: 'drugs', label: 'Concomitant antiplatelets / NSAIDs (+1)', points: 1 },
    { id: 'alcohol', label: 'Alcohol excess (+1)', points: 1 },
  ],
  wells_dvt: [
    { id: 'cancer', label: 'Active cancer (+1)', points: 1 },
    { id: 'paralysis', label: 'Paralysis, paresis or recent plaster immobilization (+1)', points: 1 },
    { id: 'bedridden', label: 'Bedridden > 3 days or major surgery within 12 weeks (+1)', points: 1 },
    { id: 'tenderness', label: 'Localized tenderness along deep venous system (+1)', points: 1 },
    { id: 'entire_leg', label: 'Entire leg swollen (+1)', points: 1 },
    { id: 'calf', label: 'Calf swelling > 3 cm compared with asymptomatic side (+1)', points: 1 },
    { id: 'pitting', label: 'Pitting edema confined to symptomatic leg (+1)', points: 1 },
    { id: 'collateral', label: 'Collateral superficial veins (+1)', points: 1 },
    { id: 'prior_dvt', label: 'Previously documented DVT (+1)', points: 1 },
    { id: 'alt_dx', label: 'Alternative diagnosis at least as likely as DVT (-2)', points: -2 },
  ],
  wells_pe: [
    { id: 'dvt_signs', label: 'Clinical signs and symptoms of DVT (+3)', points: 3 },
    { id: 'pe_likely', label: 'PE is #1 diagnosis or equally likely (+3)', points: 3 },
    { id: 'hr100', label: 'Heart rate > 100 bpm (+1.5)', points: 1.5 },
    { id: 'immob', label: 'Immobilization ≥ 3 days or surgery in past 4 weeks (+1.5)', points: 1.5 },
    { id: 'prev_vte', label: 'Previous objectively diagnosed PE or DVT (+1.5)', points: 1.5 },
    { id: 'hemoptysis', label: 'Hemoptysis (+1)', points: 1 },
    { id: 'malignancy', label: 'Malignancy with treatment within 6 months or palliative (+1)', points: 1 },
  ],
  perc: [
    { id: 'age50', label: 'Age ≥ 50 years', points: 1 },
    { id: 'hr100', label: 'Heart rate ≥ 100 bpm', points: 1 },
    { id: 'spo2', label: 'SpO₂ < 95% on room air', points: 1 },
    { id: 'leg', label: 'Unilateral leg swelling', points: 1 },
    { id: 'hemoptysis', label: 'Hemoptysis', points: 1 },
    { id: 'surgery', label: 'Recent surgery or trauma (≤ 4 weeks)', points: 1 },
    { id: 'prior_vte', label: 'Prior PE or DVT', points: 1 },
    { id: 'hormone', label: 'Exogenous estrogen use', points: 1 },
  ],
  centor: [
    { id: 'exudate', label: 'Tonsillar exudates or swelling (+1)', points: 1 },
    { id: 'nodes', label: 'Tender anterior cervical lymphadenopathy (+1)', points: 1 },
    { id: 'fever', label: 'History of fever > 38 °C (+1)', points: 1 },
    { id: 'no_cough', label: 'Absence of cough (+1)', points: 1 },
  ],
  curb65: [
    { id: 'confusion', label: 'New confusion (+1)', points: 1 },
    { id: 'urea', label: 'Urea > 7 mmol/L (BUN > 19 mg/dL) (+1)', points: 1 },
    { id: 'rr30', label: 'Respiratory rate ≥ 30 /min (+1)', points: 1 },
    { id: 'bp', label: 'SBP < 90 mmHg or DBP ≤ 60 mmHg (+1)', points: 1 },
    { id: 'age65', label: 'Age ≥ 65 years (+1)', points: 1 },
  ],
  stopbang: [
    { id: 'snoring', label: 'Snoring loudly (louder than talking or heard through closed doors) (+1)', points: 1 },
    { id: 'tired', label: 'Tired, fatigued or sleepy during daytime (+1)', points: 1 },
    { id: 'observed', label: 'Observed stopping breathing or choking/gasping during sleep (+1)', points: 1 },
    { id: 'pressure', label: 'High blood pressure (treated or untreated) (+1)', points: 1 },
    { id: 'bmi35', label: 'BMI > 35 kg/m² (+1)', points: 1 },
    { id: 'age50', label: 'Age > 50 years (+1)', points: 1 },
    { id: 'neck40', label: 'Neck circumference > 40 cm (+1)', points: 1 },
    { id: 'male', label: 'Male sex (+1)', points: 1 },
  ],
  qsofa: [
    { id: 'rr22', label: 'Respiratory rate ≥ 22 /min (+1)', points: 1 },
    { id: 'mentation', label: 'Altered mentation (GCS < 15) (+1)', points: 1 },
    { id: 'sbp100', label: 'Systolic BP ≤ 100 mmHg (+1)', points: 1 },
  ],
};

export interface SelectScoreDomain {
  id: string;
  label: string;
  options: ReadonlyArray<{ value: number; label: string }>;
}

export const DOMAIN_SCORES: Partial<Record<ConsultEquation, readonly SelectScoreDomain[]>> = {
  heart: [
    { id: 'history', label: 'History', options: [{ value: 0, label: 'Slightly suspicious (0)' }, { value: 1, label: 'Moderately suspicious (1)' }, { value: 2, label: 'Highly suspicious (2)' }] },
    { id: 'ecg', label: 'ECG', options: [{ value: 0, label: 'Normal (0)' }, { value: 1, label: 'Non-specific repolarization disturbance (1)' }, { value: 2, label: 'Significant ST depression (2)' }] },
    { id: 'age', label: 'Age', options: [{ value: 0, label: '< 45 years (0)' }, { value: 1, label: '45–64 years (1)' }, { value: 2, label: '≥ 65 years (2)' }] },
    { id: 'risk', label: 'Risk factors', options: [{ value: 0, label: 'No known risk factors (0)' }, { value: 1, label: '1–2 risk factors (1)' }, { value: 2, label: '≥ 3 risk factors or atherosclerotic disease (2)' }] },
    { id: 'troponin', label: 'Initial troponin', options: [{ value: 0, label: '≤ normal limit (0)' }, { value: 1, label: '1–3× normal limit (1)' }, { value: 2, label: '> 3× normal limit (2)' }] },
  ],
  child_pugh: [
    { id: 'bili', label: 'Total bilirubin', options: [{ value: 1, label: '< 34 µmol/L (< 2 mg/dL) (1)' }, { value: 2, label: '34–50 µmol/L (2–3 mg/dL) (2)' }, { value: 3, label: '> 50 µmol/L (> 3 mg/dL) (3)' }] },
    { id: 'alb', label: 'Serum albumin', options: [{ value: 1, label: '> 35 g/L (1)' }, { value: 2, label: '28–35 g/L (2)' }, { value: 3, label: '< 28 g/L (3)' }] },
    { id: 'inr', label: 'INR', options: [{ value: 1, label: '< 1.7 (1)' }, { value: 2, label: '1.7–2.2 (2)' }, { value: 3, label: '> 2.2 (3)' }] },
    { id: 'ascites', label: 'Ascites', options: [{ value: 1, label: 'None (1)' }, { value: 2, label: 'Mild / diuretic-controlled (2)' }, { value: 3, label: 'Moderate to severe (3)' }] },
    { id: 'enceph', label: 'Hepatic encephalopathy', options: [{ value: 1, label: 'None (1)' }, { value: 2, label: 'Grade 1–2 (2)' }, { value: 3, label: 'Grade 3–4 (3)' }] },
  ],
  phq9: [
    { id: 'q1', label: '1. Little interest or pleasure', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
    { id: 'q2', label: '2. Feeling down, depressed, or hopeless', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
    { id: 'q3', label: '3. Sleep trouble', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
    { id: 'q4', label: '4. Tiredness or little energy', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
    { id: 'q5', label: '5. Poor appetite or overeating', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
    { id: 'q6', label: '6. Feeling bad about yourself', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
    { id: 'q7', label: '7. Trouble concentrating', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
    { id: 'q8', label: '8. Psychomotor slowing or restlessness', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
    { id: 'q9', label: '9. Thoughts of self-harm or being better off dead', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
  ],
  gad7: [
    { id: 'g1', label: '1. Feeling nervous, anxious or on edge', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
    { id: 'g2', label: '2. Unable to stop or control worrying', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
    { id: 'g3', label: '3. Worrying too much about different things', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
    { id: 'g4', label: '4. Trouble relaxing', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
    { id: 'g5', label: '5. Restlessness', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
    { id: 'g6', label: '6. Becoming easily annoyed or irritable', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
    { id: 'g7', label: '7. Feeling afraid as if something awful might happen', options: [{ value: 0, label: '0 Not at all' }, { value: 1, label: '1 Several days' }, { value: 2, label: '2 > half the days' }, { value: 3, label: '3 Nearly every day' }] },
  ],
  auditc: [
    { id: 'a1', label: '1. Frequency of alcohol-containing drinks', options: [{ value: 0, label: '0 Never' }, { value: 1, label: '1 Monthly or less' }, { value: 2, label: '2 2–4×/month' }, { value: 3, label: '3 2–3×/week' }, { value: 4, label: '4 ≥4×/week' }] },
    { id: 'a2', label: '2. Typical drinks on a drinking day', options: [{ value: 0, label: '0 1–2 drinks' }, { value: 1, label: '1 3–4 drinks' }, { value: 2, label: '2 5–6 drinks' }, { value: 3, label: '3 7–9 drinks' }, { value: 4, label: '4 ≥10 drinks' }] },
    { id: 'a3', label: '3. Frequency of ≥ 6 drinks on one occasion', options: [{ value: 0, label: '0 Never' }, { value: 1, label: '1 Less than monthly' }, { value: 2, label: '2 Monthly' }, { value: 3, label: '3 Weekly' }, { value: 4, label: '4 Daily or almost daily' }] },
  ],
  gcs: [
    { id: 'eye', label: 'Eye opening (E)', options: [{ value: 1, label: '1 None' }, { value: 2, label: '2 To pressure / pain' }, { value: 3, label: '3 To sound / speech' }, { value: 4, label: '4 Spontaneous' }] },
    { id: 'verbal', label: 'Verbal response (V)', options: [{ value: 1, label: '1 None' }, { value: 2, label: '2 Sounds' }, { value: 3, label: '3 Words' }, { value: 4, label: '4 Confused' }, { value: 5, label: '5 Oriented' }] },
    { id: 'motor', label: 'Motor response (M)', options: [{ value: 1, label: '1 None' }, { value: 2, label: '2 Extension' }, { value: 3, label: '3 Abnormal flexion' }, { value: 4, label: '4 Normal flexion' }, { value: 5, label: '5 Localizing' }, { value: 6, label: '6 Obeys commands' }] },
  ],
  epworth: [
    { id: 'e1', label: '1. Sitting and reading', options: [{ value: 0, label: '0 Never doze' }, { value: 1, label: '1 Slight chance' }, { value: 2, label: '2 Moderate chance' }, { value: 3, label: '3 High chance' }] },
    { id: 'e2', label: '2. Watching TV', options: [{ value: 0, label: '0 Never doze' }, { value: 1, label: '1 Slight chance' }, { value: 2, label: '2 Moderate chance' }, { value: 3, label: '3 High chance' }] },
    { id: 'e3', label: '3. Sitting inactive in a public place', options: [{ value: 0, label: '0 Never doze' }, { value: 1, label: '1 Slight chance' }, { value: 2, label: '2 Moderate chance' }, { value: 3, label: '3 High chance' }] },
    { id: 'e4', label: '4. Passenger in a car for an hour', options: [{ value: 0, label: '0 Never doze' }, { value: 1, label: '1 Slight chance' }, { value: 2, label: '2 Moderate chance' }, { value: 3, label: '3 High chance' }] },
    { id: 'e5', label: '5. Lying down to rest in the afternoon', options: [{ value: 0, label: '0 Never doze' }, { value: 1, label: '1 Slight chance' }, { value: 2, label: '2 Moderate chance' }, { value: 3, label: '3 High chance' }] },
    { id: 'e6', label: '6. Sitting and talking to someone', options: [{ value: 0, label: '0 Never doze' }, { value: 1, label: '1 Slight chance' }, { value: 2, label: '2 Moderate chance' }, { value: 3, label: '3 High chance' }] },
    { id: 'e7', label: '7. Sitting quietly after lunch without alcohol', options: [{ value: 0, label: '0 Never doze' }, { value: 1, label: '1 Slight chance' }, { value: 2, label: '2 Moderate chance' }, { value: 3, label: '3 High chance' }] },
    { id: 'e8', label: '8. In a car, stopped for a few minutes in traffic', options: [{ value: 0, label: '0 Never doze' }, { value: 1, label: '1 Slight chance' }, { value: 2, label: '2 Moderate chance' }, { value: 3, label: '3 High chance' }] },
  ],
};

export type Calculation = { value: string; note: string; band?: string; alert?: string };

export function calculateConsultation(kind: ConsultEquation, v: ConsultInputs, today: string): Calculation | null {
  if (!/^\d{4}-\d\d-\d\d$/.test(v.date) || !parseCalendarDate(v.date) || v.date > today) return null;
  let value: string;
  let inputs: string;
  let band: string | undefined;
  let alert: string | undefined;

  if (kind === 'bmi' || kind === 'bsa') {
    const height = num(v.height);
    const weight = num(v.weight);
    const metric = v.system === 'metric';
    const cm = metric ? height : height * 2.54;
    const kg = metric ? weight : weight * 0.45359237;
    if (!(cm >= 50 && cm <= 275 && kg >= 10 && kg <= 650)) return null;
    value = kind === 'bmi' ? `${bmiValue(weight, height, metric).toFixed(1)} kg/m²` : `${Math.sqrt((cm * kg) / 3600).toFixed(2)} m²`;
    inputs = `height ${height}${metric ? ' cm' : ' in'}; weight ${weight}${metric ? ' kg' : ' lb'}`;
  } else if (kind === 'egfr') {
    const age = num(v.age);
    const cr = num(v.creatinine);
    const mg = v.crUnit === 'µmol/L' ? cr / 88.4 : cr;
    if (!v.stable || !['female', 'male'].includes(v.sex) || !Number.isInteger(age) || age < 18 || age > 120 || !(mg > 0 && mg <= 40)) return null;
    value = `${egfr2021(mg, age, v.sex as 'female' | 'male').toFixed(0)} mL/min/1.73 m²`;
    inputs = `age ${age} years; equation sex ${v.sex}; serum creatinine ${cr} ${v.crUnit}`;
  } else if (kind === 'crcl') {
    const age = num(v.age);
    const cr = num(v.creatinine);
    const weight = num(v.weight);
    const kg = v.system === 'metric' ? weight : weight * 0.45359237;
    const mg = v.crUnit === 'µmol/L' ? cr / 88.4 : cr;
    if (!['female', 'male'].includes(v.sex) || !Number.isInteger(age) || age < 18 || age > 120 || !(kg >= 20 && kg <= 400) || !(mg > 0 && mg <= 40)) return null;
    value = `${cockcroftGault(mg, age, kg, v.sex as 'female' | 'male').toFixed(0)} mL/min`;
    inputs = `age ${age} years; sex ${v.sex}; weight ${weight}${v.system === 'metric' ? ' kg' : ' lb'}; serum creatinine ${cr} ${v.crUnit}`;
  } else if (kind === 'map') {
    const sbp = num(v.sbp);
    const dbp = num(v.dbp);
    if (!(sbp >= 40 && sbp <= 300 && dbp >= 20 && dbp <= 200 && sbp > dbp)) return null;
    value = `${Math.round((sbp + 2 * dbp) / 3)} mmHg`;
    inputs = `BP ${sbp}/${dbp} mmHg`;
  } else if (kind === 'framingham') {
    const age = num(v.age);
    const tc = num(v.totalChol);
    const hdl = num(v.hdlChol);
    const sbp = num(v.sbp);
    if (!['female', 'male'].includes(v.sex) || !Number.isInteger(age) || age < 30 || age > 74 || !(tc >= 2 && tc <= 15) || !(hdl >= 0.4 && hdl <= 4) || !(sbp >= 70 && sbp <= 260)) return null;
    const pct = framingham10YearPercent({
      age,
      sex: v.sex as 'female' | 'male',
      totalCholMmol: tc,
      hdlMmol: hdl,
      sbp,
      bpTreated: v.bpTreated,
      smoker: v.smoker,
      diabetes: v.diabetes,
    });
    band = pct < 10 ? 'Low (<10%)' : pct < 20 ? 'Intermediate (10–19.9%)' : 'High (≥20%)';
    value = `${pct.toFixed(1)}% (${band})`;
    inputs = `age ${age}; sex ${v.sex}; TC ${tc} mmol/L; HDL ${hdl} mmol/L; SBP ${sbp} mmHg (${v.bpTreated ? 'treated' : 'untreated'}); smoker: ${v.smoker ? 'yes' : 'no'}; diabetes: ${v.diabetes ? 'yes' : 'no'}`;
  } else if (kind === 'meld_na') {
    const bili = num(v.bilirubin);
    const inr = num(v.inr);
    const cr = num(v.creatinine);
    const na = num(v.sodium);
    const biliMg = v.biliUnit === 'µmol/L' ? bili / 17.1 : bili;
    const crMg = v.crUnit === 'µmol/L' ? cr / 88.4 : cr;
    if (!(biliMg > 0 && biliMg <= 80 && inr >= 0.5 && inr <= 20 && crMg > 0 && crMg <= 30 && na >= 100 && na <= 180)) return null;
    const cBili = Math.max(1, biliMg);
    const cInr = Math.max(1, inr);
    const cCr = v.dialysis ? 4 : Math.min(4, Math.max(1, crMg));
    const meld = Math.round(9.57 * Math.log(cCr) + 3.78 * Math.log(cBili) + 11.2 * Math.log(cInr) + 6.43);
    const cNa = Math.min(137, Math.max(125, na));
    const meldNa = meld > 11 ? Math.round(meld + 1.32 * (137 - cNa) - 0.033 * meld * (137 - cNa)) : meld;
    const clamped = Math.min(40, Math.max(6, meldNa));
    value = `${clamped} (MELD-Na; base MELD ${Math.min(40, Math.max(6, meld))})`;
    inputs = `bilirubin ${bili} ${v.biliUnit}; INR ${inr}; creatinine ${cr} ${v.crUnit}; Na ${na} mmol/L; dialysis: ${v.dialysis ? 'yes' : 'no'}`;
  } else if (kind === 'corrected_ca') {
    const ca = num(v.calcium);
    const alb = num(v.albumin);
    if (v.caUnit === 'mmol/L') {
      const albGL = v.albUnit === 'g/L' ? alb : alb * 10;
      if (!(ca >= 0.5 && ca <= 5 && albGL >= 5 && albGL <= 70)) return null;
      const corr = ca + 0.02 * (40 - albGL);
      value = `${corr.toFixed(2)} mmol/L`;
      inputs = `calcium ${ca} mmol/L; albumin ${alb} ${v.albUnit}`;
    } else {
      const albGdl = v.albUnit === 'g/dL' ? alb : alb / 10;
      if (!(ca >= 2 && ca <= 20 && albGdl >= 0.5 && albGdl <= 7)) return null;
      const corr = ca + 0.8 * (4.0 - albGdl);
      value = `${corr.toFixed(2)} mg/dL`;
      inputs = `calcium ${ca} mg/dL; albumin ${alb} ${v.albUnit}`;
    }
  } else if (kind === 'anion_gap') {
    const na = num(v.sodium);
    const cl = num(v.chloride);
    const hco3 = num(v.bicarbonate);
    if (!(na >= 90 && na <= 200 && cl >= 50 && cl <= 160 && hco3 >= 2 && hco3 <= 60)) return null;
    const ag = na - (cl + hco3);
    const alb = v.albumin.trim() ? num(v.albumin) : NaN;
    if (!Number.isNaN(alb)) {
      const albGL = v.albUnit === 'g/L' ? alb : alb * 10;
      if (!(albGL >= 5 && albGL <= 70)) return null;
      const corr = ag + 0.25 * (40 - albGL);
      value = `${ag.toFixed(1)} mmol/L (albumin-corrected ${corr.toFixed(1)} mmol/L)`;
      inputs = `Na ${na}, Cl ${cl}, HCO₃ ${hco3} mmol/L; albumin ${alb} ${v.albUnit}`;
    } else {
      value = `${ag.toFixed(1)} mmol/L`;
      inputs = `Na ${na}, Cl ${cl}, HCO₃ ${hco3} mmol/L`;
    }
  } else if (kind === 'steroid_equiv') {
    const dose = num(v.steroidDoseMg);
    if (!(dose > 0 && dose <= 2000)) return null;
    const equiv = (dose / STEROID_EQUIV_MG[v.fromSteroid]) * STEROID_EQUIV_MG[v.toSteroid];
    value = `${equiv < 10 ? equiv.toFixed(2) : equiv.toFixed(1)} mg ${v.toSteroid}`;
    inputs = `${dose} mg ${v.fromSteroid} converted to equivalent anti-inflammatory glucocorticoid dose of ${v.toSteroid}`;
  } else if (kind === 'fib4') {
    const age = num(v.age);
    const ast = num(v.ast);
    const alt = num(v.alt);
    const plt = num(v.platelets);
    if (!Number.isInteger(age) || age < 18 || age > 120 || !(ast > 0 && ast <= 5000) || !(alt > 0 && alt <= 5000) || !(plt >= 10 && plt <= 1500)) return null;
    const score = (age * ast) / (plt * Math.sqrt(alt));
    const lowCutoff = age >= 65 ? 2.0 : 1.3;
    band = score < lowCutoff ? `Low fibrosis risk (<${lowCutoff.toFixed(1)})` : score <= 2.67 ? 'Indeterminate (consider elastography)' : 'High risk for advanced fibrosis (>2.67)';
    value = `${score.toFixed(2)} (${band})`;
    inputs = `age ${age} years; AST ${ast} U/L; ALT ${alt} U/L; platelets ${plt} ×10⁹/L`;
  } else if (kind === 'osmolality') {
    const na = num(v.sodium);
    const gluc = num(v.glucose);
    const urea = num(v.urea);
    if (!(na >= 90 && na <= 200 && gluc >= 0.5 && gluc <= 120 && urea >= 0.5 && urea <= 100)) return null;
    const calc = 2 * na + gluc + urea;
    const meas = v.measuredOsm.trim() ? num(v.measuredOsm) : NaN;
    if (!Number.isNaN(meas)) {
      if (!(meas >= 180 && meas <= 500)) return null;
      const gap = meas - calc;
      const sign = gap >= 0 ? '+' : '';
      band = gap > 10 ? 'Elevated osmolar gap (>10 mOsm/kg)' : 'Within typical gap range (≤10 mOsm/kg)';
      value = `${calc.toFixed(1)} mOsm/kg (osmolar gap ${sign}${gap.toFixed(1)} mOsm/kg)`;
      inputs = `Na ${na} mmol/L; glucose ${gluc} mmol/L; urea ${urea} mmol/L; measured osmolality ${meas} mOsm/kg`;
      if (gap > 10) alert = 'Osmolar gap exceeds 10 mOsm/kg — evaluate promptly for unmeasured osmoles (e.g., ethanol, toxic alcohols, mannitol).';
    } else {
      value = `${calc.toFixed(1)} mOsm/kg`;
      inputs = `Na ${na} mmol/L; glucose ${gluc} mmol/L; urea ${urea} mmol/L`;
    }
  } else if (kind === 'corrected_na') {
    const na = num(v.sodium);
    const gluc = num(v.glucose);
    const glucMg = v.glucUnit === 'mmol/L' ? gluc * 18.0182 : gluc;
    if (!(na >= 90 && na <= 200 && glucMg >= 100 && glucMg <= 2500)) return null;
    const katz = na + 1.6 * ((glucMg - 100) / 100);
    if (glucMg > 400) {
      const hillier = na + 2.4 * ((glucMg - 100) / 100);
      value = `${katz.toFixed(1)} mmol/L (Katz 1.6) · ${hillier.toFixed(1)} mmol/L (Hillier 2.4 for glucose >22.2 mmol/L)`;
    } else {
      value = `${katz.toFixed(1)} mmol/L (Katz 1.6)`;
    }
    inputs = `measured Na ${na} mmol/L; glucose ${gluc} ${v.glucUnit}`;
  } else if (kind === 'winters') {
    const hco3 = num(v.bicarbonate);
    if (!(hco3 >= 2 && hco3 <= 24)) return null;
    const expected = 1.5 * hco3 + 8;
    const low = expected - 2;
    const high = expected + 2;
    const meas = v.measuredPaco2.trim() ? num(v.measuredPaco2) : NaN;
    if (!Number.isNaN(meas)) {
      if (!(meas >= 10 && meas <= 120)) return null;
      band = meas < low ? 'Concomitant respiratory alkalosis' : meas > high ? 'Concomitant respiratory acidosis' : 'Appropriate respiratory compensation';
      value = `Expected PaCO₂ ${low.toFixed(1)}–${high.toFixed(1)} mmHg (${band})`;
      inputs = `HCO₃ ${hco3} mmol/L; measured PaCO₂ ${meas} mmHg`;
    } else {
      value = `Expected PaCO₂ ${low.toFixed(1)}–${high.toFixed(1)} mmHg (midpoint ${expected.toFixed(1)} mmHg)`;
      inputs = `HCO₃ ${hco3} mmol/L`;
    }
  } else if (kind === 'ldl_friedewald') {
    const tc = num(v.totalChol);
    const hdl = num(v.hdlChol);
    const tg = num(v.triglycerides);
    if (!(tc >= 1 && tc <= 25 && hdl >= 0.2 && hdl <= 6 && tg >= 0.2 && tg <= 50 && tc > hdl)) return null;
    const nonHdl = tc - hdl;
    if (tg > 4.5) {
      band = 'Friedewald LDL-C invalid (TG > 4.5 mmol/L)';
      value = `Non-HDL-C ${nonHdl.toFixed(2)} mmol/L (Friedewald LDL-C withheld at TG > 4.5 mmol/L)`;
      alert = 'Triglycerides exceed 4.5 mmol/L — Friedewald LDL-C is unreliable; use Non-HDL-C or ApoB per CCS Lipids guidance.';
    } else {
      const ldl = tc - hdl - tg / 2.2;
      if (ldl < 0) return null;
      value = `LDL-C ${ldl.toFixed(2)} mmol/L · Non-HDL-C ${nonHdl.toFixed(2)} mmol/L`;
    }
    inputs = `TC ${tc} mmol/L; HDL-C ${hdl} mmol/L; TG ${tg} mmol/L`;
  } else if (kind === 'a1c_eag') {
    const a1c = num(v.a1c);
    if (!(a1c >= 3.5 && a1c <= 20)) return null;
    const eagMmol = 1.59 * a1c - 2.59;
    const eagMg = 28.7 * a1c - 46.7;
    value = `${eagMmol.toFixed(1)} mmol/L (${Math.round(eagMg)} mg/dL)`;
    inputs = `HbA1c ${a1c}%`;
  } else if (kind === 'free_water_deficit') {
    const wt = num(v.weight);
    const kg = v.system === 'metric' ? wt : wt * 0.45359237;
    const na = num(v.sodium);
    const factor = v.tbwFactor ? Number(v.tbwFactor) : NaN;
    if (!(kg >= 20 && kg <= 400 && na >= 141 && na <= 200 && Number.isFinite(factor))) return null;
    const deficitL = factor * kg * (na / 140 - 1);
    value = `${deficitL.toFixed(2)} L free water deficit`;
    inputs = `weight ${wt}${v.system === 'metric' ? ' kg' : ' lb'}; TBW factor ${v.tbwFactor}; serum Na ${na} mmol/L`;
  } else if (kind === 'qtc') {
    const qt = num(v.qtMs);
    const hr = num(v.hrBpm);
    if (!(qt >= 150 && qt <= 900 && hr >= 20 && hr <= 260)) return null;
    const rr = 60 / hr;
    const bazett = Math.round(qt / Math.sqrt(rr));
    const fridericia = Math.round(qt / Math.cbrt(rr));
    const maxQtc = Math.max(bazett, fridericia);
    if (maxQtc >= 500) {
      alert = 'QTc ≥ 500 ms carries elevated risk of Torsades de Pointes — review QT-prolonging medications and electrolytes urgently.';
    }
    value = `Fridericia ${fridericia} ms · Bazett ${bazett} ms`;
    inputs = `QT ${qt} ms; HR ${hr} bpm`;
  } else if (kind === 'fena') {
    const pNa = num(v.sodium);
    const uNa = num(v.urineSodium);
    const pCr = num(v.creatinine);
    const pCrUmol = v.crUnit === 'µmol/L' ? pCr : pCr * 88.4;
    const uCrMmol = num(v.urineCreatinineMmol);
    if (!(pNa >= 90 && pNa <= 200 && uNa > 0 && uNa <= 400 && pCrUmol > 0 && pCrUmol <= 3536 && uCrMmol > 0 && uCrMmol <= 100)) return null;
    const fena = ((uNa * pCrUmol) / (pNa * (uCrMmol * 1000))) * 100;
    band = fena < 1 ? '<1% (prerenal pattern if oliguric & off diuretics)' : fena <= 2 ? '1–2% (indeterminate)' : '>2% (suggests intrinsic tubular injury)';
    value = `${fena.toFixed(2)}% (${band})`;
    inputs = `serum Na ${pNa} mmol/L; urine Na ${uNa} mmol/L; serum Cr ${pCr} ${v.crUnit}; urine Cr ${uCrMmol} mmol/L`;
  } else if (kind === 'parkland') {
    const wt = num(v.weight);
    const kg = v.system === 'metric' ? wt : wt * 0.45359237;
    const tbsa = num(v.tbsaPct);
    if (!(kg >= 10 && kg <= 350 && tbsa >= 1 && tbsa <= 100)) return null;
    const totalMl = Math.round(4 * kg * tbsa);
    const halfMl = Math.round(totalMl / 2);
    value = `${totalMl} mL / 24 hr (${halfMl} mL in first 8 hr [${Math.round(halfMl / 8)} mL/hr], then ${halfMl} mL over 16 hr [${Math.round(halfMl / 16)} mL/hr])`;
    inputs = `weight ${wt}${v.system === 'metric' ? ' kg' : ' lb'}; burn area ${tbsa}% TBSA`;
  } else if (kind === 'maddrey') {
    const pt = num(v.patientPt);
    const ctrl = num(v.controlPt);
    const bili = num(v.bilirubin);
    const biliMg = v.biliUnit === 'µmol/L' ? bili / 17.1 : bili;
    if (!(pt >= 8 && pt <= 120 && ctrl >= 8 && ctrl <= 20 && biliMg > 0 && biliMg <= 80)) return null;
    const df = 4.6 * (pt - ctrl) + biliMg;
    band = df >= 32 ? 'Severe (≥32)' : 'Non-severe (<32)';
    if (df >= 32) {
      alert = 'Maddrey DF ≥ 32 indicates severe alcoholic hepatitis — assess contraindications and specialist hepatology guidance.';
    }
    value = `${df.toFixed(1)} (${band})`;
    inputs = `patient PT ${pt} s; control PT ${ctrl} s; bilirubin ${bili} ${v.biliUnit}`;
  } else if (kind === 'rpi') {
    const retic = num(v.reticPct);
    const hct = num(v.hematocritPct);
    if (!(retic >= 0.05 && retic <= 50 && hct >= 5 && hct <= 70)) return null;
    const maturation = hct >= 35 ? 1.0 : hct >= 25 ? 1.5 : hct >= 15 ? 2.0 : 2.5;
    const rpi = (retic * (hct / 45)) / maturation;
    band = rpi < 2 ? 'Hypoproliferative (<2.0)' : 'Appropriate marrow response (≥2.0)';
    value = `${rpi.toFixed(2)} (${band})`;
    inputs = `reticulocytes ${retic}%; hematocrit ${hct}% (maturation factor ${maturation})`;
  } else if (kind === 'centor') {
    const age = num(v.age);
    if (!Number.isInteger(age) || age < 3 || age > 120) return null;
    const criteria = CHECKLIST_CRITERIA.centor!;
    const checked = criteria.filter((c) => v.checks[c.id]);
    const agePoints = age <= 14 ? 1 : age >= 45 ? -1 : 0;
    const total = checked.reduce((sum, c) => sum + c.points, 0) + agePoints;
    band = total <= 0 ? 'Very low risk' : total === 1 ? 'Low risk' : total <= 3 ? 'Intermediate risk' : 'Higher probability';
    value = `${total} (${band})`;
    inputs = `age ${age} years (${agePoints >= 0 ? `+${agePoints}` : agePoints}); criteria present: ${checked.length ? checked.map((c) => c.id).join(', ') : 'none'}`;
  } else if (CHECKLIST_CRITERIA[kind]) {
    const criteria = CHECKLIST_CRITERIA[kind]!;
    const checked = criteria.filter((c) => v.checks[c.id]);
    // CHA2DS2-VASc: age ≥ 75 supersedes age 65–74
    const effective = kind === 'chads2vasc' && v.checks.age75 ? checked.filter((c) => c.id !== 'age65') : checked;
    const total = effective.reduce((sum, c) => sum + c.points, 0);
    if (kind === 'chads2vasc') band = total === 0 ? 'Low' : total === 1 ? 'Moderate' : 'Elevated (≥2)';
    else if (kind === 'hasbled') band = total >= 3 ? 'Higher bleeding risk (≥3)' : 'Lower bleeding risk (0–2)';
    else if (kind === 'wells_dvt') band = total >= 2 ? 'DVT likely (≥2)' : 'DVT unlikely (<2)';
    else if (kind === 'wells_pe') band = total > 4 ? 'PE likely (>4)' : 'PE unlikely (≤4)';
    else if (kind === 'perc') band = total === 0 ? 'PERC negative (0/8)' : `PERC positive (${total}/8)`;
    else if (kind === 'curb65') band = total <= 1 ? 'Low severity (0–1)' : total === 2 ? 'Moderate severity (2)' : 'High severity (3–5)';
    else if (kind === 'stopbang') band = total <= 2 ? 'Low OSA risk (0–2)' : total <= 4 ? 'Intermediate OSA risk (3–4)' : 'High OSA risk (5–8)';
    else if (kind === 'qsofa') {
      band = total >= 2 ? 'High risk (≥2)' : 'Lower immediate risk (0–1)';
      if (total >= 2) alert = 'qSOFA ≥ 2 — assess urgently for organ dysfunction and sepsis workup per local pathway.';
    }
    value = `${total}${band ? ` (${band})` : ''}`;
    inputs = `criteria selected: ${effective.length ? effective.map((c) => c.id).join(', ') : 'none'}`;
  } else if (DOMAIN_SCORES[kind]) {
    const domains = DOMAIN_SCORES[kind]!;
    let total = 0;
    const parts: string[] = [];
    for (const d of domains) {
      const val = v.scores[d.id];
      if (typeof val !== 'number' || !d.options.some((o) => o.value === val)) return null;
      total += val;
      parts.push(`${d.id}=${val}`);
    }
    if (kind === 'heart') band = total <= 3 ? 'Low (0–3)' : total <= 6 ? 'Moderate (4–6)' : 'High (7–10)';
    else if (kind === 'child_pugh') band = total <= 6 ? 'Class A (5–6)' : total <= 9 ? 'Class B (7–9)' : 'Class C (10–15)';
    else if (kind === 'phq9') {
      band = total <= 4 ? 'Minimal (0–4)' : total <= 9 ? 'Mild (5–9)' : total <= 14 ? 'Moderate (10–14)' : total <= 19 ? 'Moderately severe (15–19)' : 'Severe (20–27)';
      if ((v.scores.q9 ?? 0) > 0) alert = 'PHQ-9 item 9 is non-zero — perform and document a direct clinical safety assessment.';
    } else if (kind === 'gad7') {
      band = total <= 4 ? 'Minimal (0–4)' : total <= 9 ? 'Mild (5–9)' : total <= 14 ? 'Moderate (10–14)' : 'Severe (15–21)';
    } else if (kind === 'auditc') {
      band = total >= 4 ? 'Positive screen (≥4 men / ≥3 women)' : total === 3 ? 'Positive screen for women (≥3)' : 'Negative screen';
    } else if (kind === 'epworth') {
      band = total <= 10 ? 'Normal (0–10)' : total <= 12 ? 'Mild excessive sleepiness (11–12)' : total <= 15 ? 'Moderate excessive sleepiness (13–15)' : 'Severe excessive sleepiness (16–24)';
    } else if (kind === 'gcs') {
      const e = v.scores.eye;
      const vr = v.scores.verbal;
      const m = v.scores.motor;
      band = total >= 13 ? 'Mild (13–15)' : total >= 9 ? 'Moderate (9–12)' : 'Severe (3–8)';
      if (total <= 8) alert = 'GCS ≤ 8 — assess airway protection and urgent resuscitation immediately.';
      value = `${total}/15 (E${e} V${vr} M${m} · ${band})`;
      inputs = `E${e}, V${vr}, M${m}`;
      return {
        value,
        band,
        alert,
        note: `${consultationEquations[kind].label}: ${value}. Manually entered measurements (${v.date}): ${inputs}.`,
      };
    }
    value = `${total}${band ? ` (${band})` : ''}`;
    inputs = parts.join(', ');
  } else {
    return null;
  }

  return {
    value,
    band,
    alert,
    note: `${consultationEquations[kind].label}: ${value}. Manually entered measurements (${v.date}): ${inputs}.`,
  };
}

export interface CalculatorPrefillSuggestion {
  field: keyof Pick<
    ConsultInputs,
    'age' | 'weight' | 'height' | 'sbp' | 'dbp' | 'creatinine' | 'sodium' | 'chloride' | 'bicarbonate' | 'calcium' | 'albumin' | 'glucose' | 'urea' | 'ast' | 'alt' | 'platelets' | 'totalChol' | 'hdlChol' | 'triglycerides' | 'a1c' | 'hrBpm'
  >;
  value: string;
  matchedText: string;
}

/**
 * Deterministically scans the clinician's current draft text for candidate
 * measurements so calculators can prefill inputs with explicit clinician
 * review. Never runs automatically and never contacts an external service.
 */
export function extractCalculatorSuggestions(noteText: string): CalculatorPrefillSuggestion[] {
  if (!noteText.trim()) return [];
  const suggestions: CalculatorPrefillSuggestion[] = [];
  const push = (field: CalculatorPrefillSuggestion['field'], match: RegExpExecArray | null, group = 1) => {
    const val = match?.[group];
    if (val && !suggestions.some((s) => s.field === field)) {
      suggestions.push({ field, value: val, matchedText: match[0].trim() });
    }
  };

  push('age', /\b(\d{1,3})\s*(?:-?\s*year-?old|y\/?o\b|yo\b|yrs?\s+old)/i.exec(noteText));
  push('weight', /\b(?:wt|weight)\s*[:=]?\s*(\d{2,3}(?:\.\d+)?)\s*kg\b/i.exec(noteText));
  push('height', /\b(?:ht|height)\s*[:=]?\s*(\d{2,3}(?:\.\d+)?)\s*cm\b/i.exec(noteText));
  const bp = /\b(?:bp|blood pressure)\s*[:=]?\s*(\d{2,3})\s*\/\s*(\d{2,3})/i.exec(noteText);
  if (bp) {
    suggestions.push({ field: 'sbp', value: bp[1]!, matchedText: bp[0].trim() });
    suggestions.push({ field: 'dbp', value: bp[2]!, matchedText: bp[0].trim() });
  }
  push('creatinine', /\b(?:cr|creatinine|scr)\s*[:=]?\s*(\d{1,4}(?:\.\d+)?)\s*(?:µmol\/L|umol\/L|mmol\/L)?/i.exec(noteText));
  push('sodium', /\b(?:na|sodium)\s*[:=]?\s*(1\d{2}(?:\.\d+)?)\b/i.exec(noteText));
  push('chloride', /\b(?:cl|chloride)\s*[:=]?\s*(\d{2,3}(?:\.\d+)?)\b/i.exec(noteText));
  push('bicarbonate', /\b(?:hco3|bicarb(?:onate)?)\s*[:=]?\s*(\d{1,2}(?:\.\d+)?)\b/i.exec(noteText));
  push('calcium', /\b(?:ca|calcium)\s*[:=]?\s*([1-3]\.\d{1,2})\b/i.exec(noteText));
  push('albumin', /\b(?:alb|albumin)\s*[:=]?\s*(\d{2}(?:\.\d+)?)\s*(?:g\/L)?\b/i.exec(noteText));
  push('glucose', /\b(?:glucose|bg|blood glucose)\s*[:=]?\s*(\d{1,2}(?:\.\d+)?)\s*mmol\/L\b/i.exec(noteText));
  push('urea', /\burea\s*[:=]?\s*(\d{1,2}(?:\.\d+)?)\s*(?:mmol\/L)?\b/i.exec(noteText));
  push('ast', /\bast\s*[:=]?\s*(\d{1,4})\s*(?:U\/L)?\b/i.exec(noteText));
  push('alt', /\balt\s*[:=]?\s*(\d{1,4})\s*(?:U\/L)?\b/i.exec(noteText));
  push('platelets', /\b(?:plt|platelets?)\s*[:=]?\s*(\d{2,4})\b/i.exec(noteText));
  push('totalChol', /\b(?:total\s+cholesterol|tc)\s*[:=]?\s*(\d{1,2}(?:\.\d+)?)\s*mmol\/L\b/i.exec(noteText));
  push('hdlChol', /\bhdl(?:-c)?\s*[:=]?\s*(\d(?:\.\d+)?)\s*mmol\/L\b/i.exec(noteText));
  push('triglycerides', /\b(?:triglycerides|tg)\s*[:=]?\s*(\d{1,2}(?:\.\d+)?)\s*mmol\/L\b/i.exec(noteText));
  push('a1c', /\b(?:hba1c|a1c)\s*[:=]?\s*(\d{1,2}(?:\.\d+)?)\s*%/i.exec(noteText));
  push('hrBpm', /\b(?:hr|heart rate|pulse)\s*[:=]?\s*(\d{2,3})\s*(?:bpm|\/min)?\b/i.exec(noteText));

  return suggestions;
}
