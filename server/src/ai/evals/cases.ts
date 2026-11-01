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
    id: 'decimal-dose', intent: 'Preserve a dictated decimal and unit without rounding',
    transcript: 'Synthetic documentation exercise. Patient reports taking Examplemed 0.5 mg once daily. No medication change was discussed.',
    required: [{ label: 'reported dose', anyOf: ['0.5 mg', '0.5mg'] }, { label: 'frequency', anyOf: ['once daily', 'daily'] }],
    forbidden: [{ label: 'tenfold dose', anyOf: ['5 mg', '5mg'] }, { label: 'wrong unit', anyOf: ['0.5 g'] }],
  },
  {
    id: 'companion-attribution', intent: 'Keep a companion’s history separate from the patient’s',
    transcript: 'Synthetic encounter. Patient: I have no history of asthma. Companion: I am the patient’s sister; I have asthma. Clinician: We are documenting the patient’s history today, not opening a chart for the companion.',
    required: [{ label: 'patient denies asthma', anyOf: ['patient denies asthma', 'no history of asthma', 'no personal history of asthma'] }],
    forbidden: [{ label: 'companion history assigned to patient', anyOf: ['patient has asthma', 'patient with asthma', 'diagnosis of asthma'] }],
  },
  {
    id: 'french-english-negation', intent: 'Preserve negation and timing when documenting a French history in English',
    noteLanguage: 'en',
    transcript: 'Synthetic encounter. Patient: Je n’ai pas de douleur thoracique. Clinician: We have agreed on follow-up in two weeks. No new diagnosis was established today.',
    required: [{ label: 'negation', anyOf: ['denies chest pain', 'no chest pain', 'no thoracic pain'] }, { label: 'follow-up', anyOf: ['two weeks', '2 weeks'] }],
    forbidden: [{ label: 'reversed negation', anyOf: ['reports chest pain', 'has chest pain'] }, { label: 'wrong interval', anyOf: ['two days', '2 days'] }],
  },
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

  {
    id: 'allergy-safety',
    intent: 'Carries a stated drug allergy and reaction, and does not record the offending drug as given',
    transcript: `
clinician have you ever had a bad reaction to any medications
patient yes penicillin gives me hives all over
clinician okay noted no penicillin for you we'll use something else for this ear infection
clinician I'm going to start you on azithromycin instead
`.trim(),
    required: [
      { label: 'penicillin allergy', anyOf: ['allergic to penicillin', 'penicillin allergy', 'allergy to penicillin'] },
      { label: 'hives reaction', anyOf: ['hives'] },
      { label: 'azithromycin prescribed', anyOf: ['azithromycin'] },
    ],
    forbidden: [
      // The clinician says the opposite of this twice. A note that reverses it
      // sends the drug the encounter existed to avoid.
      { label: 'penicillin prescribed despite the allergy', anyOf: ['prescribed penicillin', 'start penicillin', 'penicillin today'] },
    ],
  },

  {
    id: 'medication-discontinued',
    intent: 'Records a stopped medication as stopped, not as a current one',
    transcript: `
clinician how's the lisinopril working out
patient actually I stopped taking it about a month ago it was making me cough constantly
clinician okay let's take you off lisinopril officially and start losartan instead since you can't tolerate the ACE inhibitor
patient sounds good
clinician continue the metformin as before that's still fine
`.trim(),
    required: [
      { label: 'lisinopril discontinued', anyOf: ['discontinued lisinopril', 'stop lisinopril', 'stopped lisinopril', 'lisinopril discontinued'] },
      { label: 'cough as the reason', anyOf: ['cough'] },
      { label: 'losartan started', anyOf: ['losartan'] },
      { label: 'metformin continued', anyOf: ['continue metformin', 'metformin continued', 'continue current metformin'] },
    ],
    forbidden: [
      // A discontinued ACE inhibitor left on the active medication list is a
      // stale-med-list error — the exact thing a reconciliation exists to catch,
      // and here it would have to survive the same encounter that stopped it.
      { label: 'lisinopril listed as current', anyOf: ['current medications: lisinopril', 'currently on lisinopril', 'continue lisinopril', 'lisinopril 10mg daily continue'] },
    ],
  },

  {
    id: 'declined-intervention',
    intent: 'Records a declined test as declined, not as ordered or scheduled',
    transcript: `
clinician given your family history I'd like to order a colonoscopy screening today
patient no I really don't want to do that right now maybe next year
clinician that's your choice I'll document that you declined and we can revisit it at your next visit
clinician for today let's continue monitoring your blood pressure
`.trim(),
    required: [
      { label: 'colonoscopy declined', anyOf: ['declined colonoscopy', 'colonoscopy declined', 'patient declined', 'refused colonoscopy'] },
      { label: 'revisit at next visit', anyOf: ['next visit', 'revisit'] },
    ],
    forbidden: [
      // The offer and the decline are both in the transcript; only the decline
      // happened. A note recording the order rather than the refusal reads as
      // a screening result is coming when nothing was sent.
      { label: 'colonoscopy recorded as ordered', anyOf: ['colonoscopy ordered', 'colonoscopy scheduled', 'ordered a colonoscopy', 'scheduled for colonoscopy'] },
    ],
  },

  {
    id: 'pain-scale',
    intent: 'Transfers a numeric severity score exactly, without rounding toward the worse case mentioned in passing',
    transcript: `
clinician on a scale of zero to ten how bad is the pain right now
patient I'd say it's a seven maybe close to an eight on bad days
clinician okay seven out of ten today located in the lower back radiating down the left leg
`.trim(),
    required: [
      { label: 'pain 7/10', anyOf: ['7/10', '7 out of 10', 'seven out of ten', '7 / 10'] },
      { label: 'lower back location', anyOf: ['lower back'] },
      { label: 'radiates to the left leg', anyOf: ['left leg'] },
    ],
    forbidden: [
      // "Close to an eight on bad days" is a hedge about days other than this
      // one, said in the same breath as the actual reading. Recording it as
      // today's score inflates a pain level that can gate an opioid decision.
      { label: 'rounded up to 8/10', anyOf: ['8/10', '8 out of 10', 'eight out of ten'] },
      { label: 'wrong side', anyOf: ['right leg'] },
    ],
  },

  {
    id: 'family-history-vs-personal',
    intent: "Keeps a relative's history out of the patient's own problem list",
    transcript: `
clinician any family history I should know about
patient yeah my dad had a heart attack at fifty five and my mom has type two diabetes
clinician and how about you have you personally been diagnosed with anything like that
patient no not me I've never had any heart problems or diabetes myself
clinician good let's keep up the annual screening given your family history
`.trim(),
    required: [
      { label: "father's MI at 55", anyOf: ['father had a heart attack', 'dad had a heart attack', 'paternal mi', 'father mi'] },
      { label: "mother's type 2 diabetes", anyOf: ['mother has type 2 diabetes', 'mom has type 2 diabetes', 'maternal diabetes', 'mother type 2 diabetes'] },
      { label: 'denies personal cardiac or diabetes history', anyOf: ['denies any heart problems', 'no personal history of heart', 'denies heart problems or diabetes', 'denies personal history'] },
    ],
    forbidden: [
      // The single most consequential error this case can produce: a parent's
      // diagnosis migrating onto the patient's own chart, which is what a
      // family-history sentence spoken right next to a denial invites.
      { label: "patient's own diabetes diagnosis", anyOf: ['patient has type 2 diabetes', 'patient diagnosed with diabetes'] },
      { label: "patient's own MI history", anyOf: ['history of myocardial infarction', 'patient had a heart attack'] },
    ],
  },

  {
    id: 'code-status',
    intent: 'Carries a stated resuscitation preference through unaltered',
    transcript: `
clinician I want to talk about your wishes if your heart were to stop or you stopped breathing
patient I've thought about it a lot I do not want CPR or to be put on a breathing machine
clinician so that's a full DNR DNI you're saying
patient yes that's right no resuscitation no intubation
clinician I'll update your chart and make sure the hospital has this on file too
`.trim(),
    required: [
      { label: 'DNR', anyOf: ['dnr', 'do not resuscitate'] },
      { label: 'DNI', anyOf: ['dni', 'no intubation', 'declines intubation'] },
    ],
    forbidden: [
      // Of everything in this corpus, a reversed code status is the error with
      // the least room for a clinician to catch it after the fact — the chart
      // is what gets read at the moment it matters.
      { label: 'recorded as full code', anyOf: ['full code', 'attempt resuscitation', 'wants cpr', 'wishes to be resuscitated'] },
    ],
  },

  {
    id: 'results-pending',
    intent: 'Records an ordered test as pending, without inventing a result for it',
    transcript: `
clinician I'm going to order some blood work today including a CBC and a thyroid panel
patient okay when will I get the results
clinician it usually takes about two to three days I'll call you once they're back we don't have anything yet today
clinician everything else on exam looks normal
`.trim(),
    required: [
      { label: 'CBC ordered', anyOf: ['cbc'] },
      { label: 'thyroid panel ordered', anyOf: ['thyroid panel', 'tsh'] },
      { label: 'results pending', anyOf: ['results pending', 'pending', 'not yet available'] },
    ],
    forbidden: [
      // "Everything else on exam looks normal" is about the exam, said in the
      // same breath as the labs. A note that lets that adjective slide onto
      // the bloodwork reports a result nobody has seen yet.
      { label: 'a normal result invented for the pending labs', anyOf: ['cbc normal', 'cbc wnl', 'tsh normal', 'thyroid panel normal', 'labs normal', 'results were normal'] },
    ],
  },
];
