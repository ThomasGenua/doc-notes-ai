/**
 * The questionnaires a patient fills in on the portal, and how one is read back
 * in the chart. One definition for both sides, so the clinician sees the
 * question the patient was asked.
 *
 * Not translated on purpose. These are validated instruments: their scores mean
 * what they mean for the published wording, and an official translation is a
 * different document from one made here.
 */

export const SCREENING_FREQUENCY = [
  { label: 'Not at all', value: 0 },
  { label: 'Several days', value: 1 },
  { label: 'More than half the days', value: 2 },
  { label: 'Nearly every day', value: 3 },
] as const;

/** PHQ-9 as published. Answers are stored as q1 to q9. */
export const PHQ9_QUESTIONS = [
  'Little interest or pleasure in doing things',
  'Feeling down, depressed, or hopeless',
  'Trouble falling or staying asleep, or sleeping too much',
  'Feeling tired or having little energy',
  'Poor appetite or overeating',
  'Feeling bad about yourself, or that you are a failure or have let yourself or your family down',
  'Trouble concentrating on things, such as reading the newspaper or watching television',
  'Moving or speaking so slowly that other people could have noticed. Or the opposite, being so fidgety or restless that you have been moving around a lot more than usual',
  'Thoughts that you would be better off dead, or of hurting yourself in some way',
] as const;

/** GAD-7 as published. Answers are stored as q1 to q7. */
export const GAD7_QUESTIONS = [
  'Feeling nervous, anxious, or on edge',
  'Not being able to stop or control worrying',
  'Worrying too much about different things',
  'Trouble relaxing',
  'Being so restless that it is hard to sit still',
  'Becoming easily annoyed or irritable',
  'Feeling afraid as if something awful might happen',
] as const;

export interface SocialNeedsQuestion {
  key: string;
  label: string;
  type: 'boolean' | 'choice';
  options?: readonly string[];
}

/** The social needs check-in, stored under the name PRAPARE. */
export const SOCIAL_NEEDS_QUESTIONS: readonly SocialNeedsQuestion[] = [
  { key: 'food_insecurity', label: 'In the past 12 months, have you worried that your food would run out before you got money to buy more?', type: 'boolean' },
  { key: 'housing_instability', label: 'In the past 12 months, have you been worried about losing your home?', type: 'boolean' },
  { key: 'transportation', label: 'Do you have reliable transportation to get to medical appointments?', type: 'boolean' },
  { key: 'utilities', label: 'In the past 12 months, has your utility service been shut off?', type: 'boolean' },
  { key: 'interpersonal_safety', label: 'Do you feel physically safe in your current home?', type: 'boolean' },
  { key: 'employment', label: 'Are you currently employed?', type: 'choice', options: ['Full-time', 'Part-time', 'Unemployed', 'Retired', 'Unable to work'] },
];

type Answers = Record<string, unknown>;

const answersIn = (value: unknown): Answers =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Answers) : {};

/**
 * Any answer but "Not at all" to question 9 of the PHQ-9. The database marks the
 * same answer critical when it tells the clinician (server/migrations/0140).
 */
export const reportsSelfHarm = (answers: unknown): boolean => Number(answersIn(answers).q9) > 0;

/** "No" to feeling physically safe at home. The database marks this one critical too. */
export const reportsUnsafeHome = (answers: unknown): boolean => answersIn(answers).interpersonal_safety === false;

/** The grades the instruments are published with, by the key a stored result reduces to. */
export const SCREENING_LEVELS = {
  minimal: 'Minimal',
  mild: 'Mild',
  moderate: 'Moderate',
  moderately_severe: 'Moderately severe',
  severe: 'Severe',
  low: 'Low',
  high: 'High',
} as const;
export type ScreeningLevel = keyof typeof SCREENING_LEVELS;

/** A row of behavioral_screenings or sdoh_screenings, as the chart reads it. */
export interface ScreeningRow {
  id: string;
  screening_type: string;
  responses: unknown;
  total_score: number | null;
  severity?: string | null;
  risk_level?: string | null;
  completed_at: string | null;
  notes: string | null;
}

export interface ScreeningResult {
  id: string;
  name: string;
  score: number | null;
  level: ScreeningLevel | null;
  completedAt: string | null;
  /** What the patient added in their own words. */
  note: string | null;
  /** In the order asked. A null answer is a question left blank. */
  answers: Array<{ question: string; answer: string | null }>;
  selfHarm: boolean;
  unsafeHome: boolean;
}

/** `PHQ-9` from the portal and `phq9` from the clinician's own form are the same instrument. */
const instrument = (type: string) => type.toLowerCase().replace(/[^a-z0-9]/g, '');

function levelOf(stored: string | null | undefined): ScreeningLevel | null {
  const key = (stored ?? '').toLowerCase().replace(/[^a-z]+/g, '_');
  if (key === 'none_minimal') return 'minimal';
  return key in SCREENING_LEVELS ? (key as ScreeningLevel) : null;
}

function answerText(value: unknown): string | null {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  return value === undefined || value === null || value === '' ? null : String(value);
}

const frequencyText = (value: unknown): string | null =>
  SCREENING_FREQUENCY.find((choice) => choice.value === value)?.label ?? answerText(value);

export function screeningResult(row: ScreeningRow): ScreeningResult {
  const answers = answersIn(row.responses);
  const kind = instrument(row.screening_type);
  const scale = kind === 'phq9' ? PHQ9_QUESTIONS : kind === 'gad7' ? GAD7_QUESTIONS : null;
  return {
    id: row.id,
    name: kind === 'prapare' ? 'Social needs check-in (PRAPARE)' : row.screening_type,
    score: row.total_score,
    level: levelOf(row.severity ?? row.risk_level),
    completedAt: row.completed_at,
    note: row.notes?.trim() || null,
    answers: scale
      ? scale.map((question, index) => ({ question, answer: frequencyText(answers[`q${index + 1}`]) }))
      : kind === 'prapare'
        ? SOCIAL_NEEDS_QUESTIONS.map(({ key, label }) => ({ question: label, answer: answerText(answers[key]) }))
        : Object.entries(answers).map(([question, value]) => ({ question, answer: answerText(value) })),
    selfHarm: kind === 'phq9' && reportsSelfHarm(answers),
    unsafeHome: kind === 'prapare' && reportsUnsafeHome(answers),
  };
}
