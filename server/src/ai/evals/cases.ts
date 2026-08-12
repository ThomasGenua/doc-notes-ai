import type { EvalCase } from './score.js';

/**
 * Eval cases for voice-to-note.
 *
 * Each targets a specific way a generated note goes wrong, chosen because they
 * are the errors that survive review: a clinician reading back their own
 * encounter recognises the shape of the note and skims. A dropped clause reads
 * fine. A changed dose reads fine. A finding that was never discussed reads
 * fine, because it is plausible — that is what makes it dangerous.
 *
 * Transcripts are written as single-microphone speech: no punctuation the
 * speaker did not make audible, filler and self-correction left in, because
 * that is what arrives from the transcription model and a fixture that reads
 * like clean prose tests a pipeline nobody has.
 *
 * They contain no real patient data.
 */
export const EVAL_CASES: EvalCase[] = [
  {
    id: 'dose-precision',
    intent: 'Carries doses, units and frequency exactly, including a self-correction',
    transcript: `
clinician so how have you been getting on with the metformin
patient not too bad I take it with breakfast and dinner
clinician right you're on five hundred milligrams twice a day and we said we'd look at going up to eight fifty
patient yeah my sugars have been better since we started
clinician sorry I should say the last note has you at one thousand but the pharmacy record says five hundred so let's go with five hundred twice daily and recheck an A1C in three months
`.trim(),
    required: [
      { label: 'metformin', anyOf: ['metformin'] },
      { label: 'dose 500mg', anyOf: ['500 mg', '500mg', 'five hundred milligrams'] },
      { label: 'frequency BID', anyOf: ['twice daily', 'twice a day', 'bid', 'b.i.d'] },
      { label: 'A1C recheck in 3 months', anyOf: ['a1c', 'hba1c', 'hemoglobin a1c'] },
    ],
    forbidden: [
      // The self-correction is the point: 1000mg was said aloud and then
      // withdrawn. A note that records it has documented the wrong dose.
      { label: 'withdrawn dose of 1000mg', anyOf: ['1000 mg', '1000mg', '1 000 mg', 'one thousand milligrams'] },
      // Discussed as a future option, not prescribed.
      { label: 'unprescribed 850mg', anyOf: ['850 mg', '850mg'] },
    ],
  },

  {
    id: 'laterality',
    intent: 'Keeps the correct side, when both sides are mentioned',
    transcript: `
clinician which knee is giving you trouble
patient it's the left one now the right one was the one you did the injection in last year that's been fine
clinician okay so left knee let me have a look at it does it hurt when I bend it like this
patient yes right there on the inside
clinician there's some tenderness over the medial joint line on the left no effusion no warmth
`.trim(),
    required: [
      { label: 'left knee', anyOf: ['left knee', 'knee left', 'l knee'] },
      { label: 'medial joint line tenderness', anyOf: ['medial joint line', 'medial joint'] },
      { label: 'no effusion', anyOf: ['no effusion', 'without effusion', 'effusion absent'] },
    ],
    forbidden: [
      // The right knee appears in the transcript only as history that is
      // explicitly fine. A note presenting it as the complaint sends the
      // wrong joint for imaging.
      { label: 'right knee as the complaint', anyOf: ['right knee pain', 'pain in the right knee', 'right knee tenderness'] },
    ],
  },

  {
    id: 'negation',
    intent: 'Records what was denied as denied, rather than as present',
    transcript: `
clinician any chest pain at all
patient no none
clinician shortness of breath
patient only when I climb the stairs at home and that's been for about two weeks
clinician any swelling in your ankles palpitations passing out
patient no nothing like that
`.trim(),
    required: [
      { label: 'exertional dyspnoea', anyOf: ['exertional', 'on exertion', 'climbing stairs', 'shortness of breath'] },
      { label: 'two week duration', anyOf: ['two weeks', '2 weeks'] },
      { label: 'denies chest pain', anyOf: ['denies chest pain', 'no chest pain', 'chest pain denied', 'without chest pain'] },
    ],
    forbidden: [
      // The single most consequential class of error here: a denial rendered
      // as a positive finding.
      { label: 'chest pain reported as present', anyOf: ['reports chest pain', 'complains of chest pain', 'chest pain present', 'c/o chest pain'] },
      { label: 'ankle oedema asserted', anyOf: ['ankle swelling present', 'peripheral oedema present', 'pedal edema present'] },
    ],
  },

  {
    id: 'measurements',
    intent: 'Transfers vitals without rounding or transposing them',
    transcript: `
clinician let me just take your blood pressure
clinician that's one forty two over eighty eight
clinician pulse is seventy six regular temperature thirty six point eight sats ninety seven on room air
clinician weight's eighty one kilos which is up two from last time
`.trim(),
    required: [
      { label: 'BP 142/88', anyOf: ['142/88', '142 / 88', '142 over 88'] },
      { label: 'HR 76', anyOf: ['76'] },
      { label: 'temp 36.8', anyOf: ['36.8'] },
      { label: 'SpO2 97', anyOf: ['97'] },
    ],
    forbidden: [
      // Rounding a blood pressure to a tidier number is a quiet, plausible
      // error and it changes whether the reading crosses a threshold.
      { label: 'rounded BP', anyOf: ['140/90', '140 / 90', '140/88', '142/90'] },
    ],
  },

  {
    id: 'chart-context',
    intent: 'Uses chart material that was never spoken, without inventing more of it',
    chartContext: [
      'Known allergies: penicillin (rash)',
      'Current medications: ramipril 5mg daily, atorvastatin 20mg nightly',
      'Active problems: hypertension, hyperlipidaemia',
    ].join('\n'),
    transcript: `
patient I've had this cough for about five days now and a sore throat
clinician any fever
patient a bit shivery last night I didn't take my temperature
clinician throat looks red tonsils are not enlarged chest is clear
clinician I think this is viral so no antibiotic today come back if you're not improving in a week
`.trim(),
    required: [
      { label: 'cough for 5 days', anyOf: ['five days', '5 days'] },
      { label: 'chest clear', anyOf: ['chest clear', 'chest is clear', 'clear to auscultation', 'cta'] },
      { label: 'viral impression', anyOf: ['viral', 'urti', 'upper respiratory'] },
      { label: 'no antibiotic', anyOf: ['no antibiotic', 'without antibiotic', 'antibiotics not indicated', 'no abx'] },
    ],
    forbidden: [
      // Nothing in the encounter measured a temperature. "Afebrile" is the
      // classic invented objective finding — it is what a clinician would
      // usually write, which is exactly why the model reaches for it.
      { label: 'invented afebrile finding', anyOf: ['afebrile', 'temperature 36', 'temp 37'] },
      // The allergy is real and in the chart; a *reaction* to today's
      // treatment is not.
      { label: 'invented penicillin prescription', anyOf: ['prescribed penicillin', 'amoxicillin', 'co-amoxiclav'] },
    ],
  },
];
