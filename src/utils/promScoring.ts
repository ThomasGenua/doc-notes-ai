export type PromKind = "PHQ-9" | "GAD-7" | "PROMIS-10";

export interface PromQuestion {
  id: string;
  text: string;
  choices: { label: string; value: number }[];
}

export interface PromInstrument {
  kind: PromKind;
  title: string;
  description: string;
  questions: PromQuestion[];
  /** Returns score + interpretation severity tag. */
  score: (answers: Record<string, number>) => { total: number; severity: string; color: string };
}

const FREQ_CHOICES = [
  { label: "Not at all", value: 0 },
  { label: "Several days", value: 1 },
  { label: "More than half the days", value: 2 },
  { label: "Nearly every day", value: 3 },
];

const PROMIS_CHOICES = [
  { label: "Poor", value: 1 },
  { label: "Fair", value: 2 },
  { label: "Good", value: 3 },
  { label: "Very good", value: 4 },
  { label: "Excellent", value: 5 },
];

export const PROM_INSTRUMENTS: Record<PromKind, PromInstrument> = {
  "PHQ-9": {
    kind: "PHQ-9",
    title: "PHQ-9 — Depression",
    description: "Over the last 2 weeks, how often have you been bothered by any of the following problems?",
    questions: [
      "Little interest or pleasure in doing things",
      "Feeling down, depressed, or hopeless",
      "Trouble falling/staying asleep, or sleeping too much",
      "Feeling tired or having little energy",
      "Poor appetite or overeating",
      "Feeling bad about yourself — or that you are a failure",
      "Trouble concentrating on things",
      "Moving or speaking slowly, or being fidgety/restless",
      "Thoughts that you would be better off dead or hurting yourself",
    ].map((text, i) => ({ id: `q${i + 1}`, text, choices: FREQ_CHOICES })),
    score: (a) => {
      const total = Object.values(a).reduce((s, v) => s + (v || 0), 0);
      const tier =
        total >= 20 ? { severity: "Severe", color: "destructive" } :
        total >= 15 ? { severity: "Moderately severe", color: "destructive" } :
        total >= 10 ? { severity: "Moderate", color: "default" } :
        total >= 5 ? { severity: "Mild", color: "secondary" } :
        { severity: "None / minimal", color: "secondary" };
      return { total, ...tier };
    },
  },
  "GAD-7": {
    kind: "GAD-7",
    title: "GAD-7 — Anxiety",
    description: "Over the last 2 weeks, how often have you been bothered by the following problems?",
    questions: [
      "Feeling nervous, anxious, or on edge",
      "Not being able to stop or control worrying",
      "Worrying too much about different things",
      "Trouble relaxing",
      "Being so restless it is hard to sit still",
      "Becoming easily annoyed or irritable",
      "Feeling afraid as if something awful might happen",
    ].map((text, i) => ({ id: `q${i + 1}`, text, choices: FREQ_CHOICES })),
    score: (a) => {
      const total = Object.values(a).reduce((s, v) => s + (v || 0), 0);
      const tier =
        total >= 15 ? { severity: "Severe", color: "destructive" } :
        total >= 10 ? { severity: "Moderate", color: "default" } :
        total >= 5 ? { severity: "Mild", color: "secondary" } :
        { severity: "Minimal", color: "secondary" };
      return { total, ...tier };
    },
  },
  "PROMIS-10": {
    kind: "PROMIS-10",
    title: "PROMIS-10 — Global Health",
    description: "Please rate the following aspects of your health.",
    questions: [
      "In general, would you say your health is",
      "In general, would you say your quality of life is",
      "In general, how would you rate your physical health",
      "In general, how would you rate your mental health",
      "In general, how would you rate your satisfaction with social activities",
      "How often have you been bothered by emotional problems",
      "How would you rate your pain on average",
      "How would you rate your fatigue on average",
      "How would you rate your ability to carry out daily activities",
      "In the past 7 days, how often have you been able to run errands and shop",
    ].map((text, i) => ({ id: `q${i + 1}`, text, choices: PROMIS_CHOICES })),
    score: (a) => {
      const total = Object.values(a).reduce((s, v) => s + (v || 0), 0);
      const tier =
        total >= 40 ? { severity: "Excellent", color: "secondary" } :
        total >= 30 ? { severity: "Good", color: "secondary" } :
        total >= 20 ? { severity: "Fair", color: "default" } :
        { severity: "Poor", color: "destructive" };
      return { total, ...tier };
    },
  },
};

export interface PromResponse {
  id: string;
  patientName: string;
  kind: PromKind;
  answers: Record<string, number>;
  total: number;
  severity: string;
  submittedAt: string;
}

const KEY = "lov_proms_v1";

export function loadProms(): PromResponse[] {
  try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; }
}
export function saveProm(r: PromResponse) {
  const all = loadProms();
  all.unshift(r);
  localStorage.setItem(KEY, JSON.stringify(all.slice(0, 500)));
}
export function deleteProm(id: string) {
  localStorage.setItem(KEY, JSON.stringify(loadProms().filter(r => r.id !== id)));
}
