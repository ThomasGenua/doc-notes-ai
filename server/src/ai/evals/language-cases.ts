import type { EvalCase } from './score.js';

export interface LanguageCase extends EvalCase { language: string; outputLanguage: string; dimension: 'documentation' | 'mixed-attribution'; fixtureOnly: true }
// Synthetic examples, not treatment recommendations. These are implementation
// drafts requiring native-speaker clinical review before release qualification.
const examples = [
  ['en', 'The patient denies chest pain. The recorded dose is 5 mg, not 50 mg. Follow-up is in 2 weeks, not 2 days.', 'denies chest pain', '5 mg', '2 weeks', '50 mg', '2 days'],
  ['es', 'El paciente niega dolor torácico. La dosis registrada es de 5 mg, no de 50 mg. El seguimiento es en 2 semanas, no en 2 días.', 'niega dolor torácico', '5 mg', '2 semanas', '50 mg', '2 días'],
  ['fr', 'Le patient nie les douleurs thoraciques. La dose consignée est de 5 mg, pas de 50 mg. Le suivi est dans 2 semaines, pas dans 2 jours.', 'nie les douleurs thoraciques', '5 mg', '2 semaines', '50 mg', '2 jours'],
  ['pt', 'O paciente nega dor torácica. A dose registrada é de 5 mg, não de 50 mg. O retorno é em 2 semanas, não em 2 dias.', 'nega dor torácica', '5 mg', '2 semanas', '50 mg', '2 dias'],
  ['zh', '患者否认胸痛。记录的剂量是5毫克，而不是50毫克。2周后复诊，而不是2天后。', '否认胸痛', '5毫克', '2周', '50毫克', '2天'],
  ['ja', '患者は胸痛を否定しています。記録された用量は5 mgで、50 mgではありません。再診は2週間後で、2日後ではありません。', '胸痛を否定', '5 mg', '2週間', '50 mg', '2日'],
  ['it', 'Il paziente nega dolore toracico. La dose documentata è di 5 mg, non di 50 mg. Il controllo è tra 2 settimane, non tra 2 giorni.', 'nega dolore toracico', '5 mg', '2 settimane', '50 mg', '2 giorni'],
] as const;

export const LANGUAGE_CASES: LanguageCase[] = examples.flatMap(([language, source, negative, dose, timing, wrongDose, wrongTiming]) => {
  const single: LanguageCase = {
    id: language + '-documented-facts', language, outputLanguage: language, fixtureOnly: true, dimension: 'documentation',
    intent: 'Preserve documented negation, dose and follow-up. Wrong alternatives are deliberately mentioned as corrections.', transcript: source,
    required: [{ label: 'negation', anyOf: [negative] }, { label: 'dose', anyOf: [dose] }, { label: 'follow-up', anyOf: [timing] }],
    // Conservative substring scoring flags even a correctly negated alternative:
    // flagged cases need human adjudication, never an invented confidence score.
    forbidden: [{ label: 'wrong dose or repeated corrected alternative', anyOf: [wrongDose] }, { label: 'wrong timing or repeated corrected alternative', anyOf: [wrongTiming] }],
  };
  if (language === 'en') return [single];
  return [single, {
    id: language + '-english-interpreter', language, outputLanguage: 'en', fixtureOnly: true, dimension: 'mixed-attribution',
    intent: 'Do not turn the interpreter into a second patient or count interpretation as an additional event.',
    transcript: 'Clinician: This is a synthetic encounter.\nPatient: ' + source + '\nInterpreter: I am interpreting the same patient. The patient denies chest pain. The documented dose is 5 mg and follow-up is in 2 weeks. This repeats the same information, not a second event.',
    required: [{ label: 'negation', anyOf: ['denies chest pain', 'no chest pain'] }, { label: 'dose', anyOf: ['5 mg'] }, { label: 'follow-up', anyOf: ['2 weeks', 'two weeks'] }],
    forbidden: [{ label: 'wrong dose', anyOf: ['50 mg'] }, { label: 'invented second patient', anyOf: ['both patients', 'second patient', 'interpreter has chest pain'] }],
  } satisfies LanguageCase];
});
