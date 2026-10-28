/**
 * Prescription lines drafted from a signed note's plan, only as written.
 *
 * Deterministic: no model reads the note, no drug database is consulted, and
 * nothing is inferred. A draft is made only from a plan sentence that names a
 * strength, each of its fields is a verbatim piece of that sentence, and a
 * field the sentence does not state is reported missing rather than filled in.
 * The clinician copies the line into the EMR's prescription writer and checks
 * or completes it there. Doses and interactions are not checked here.
 *
 * Sentences that stop, hold or avoid a drug, or describe what the patient
 * already takes, are not drafted: they are not new prescriptions. A line with
 * no prescribing verb is drafted only when it starts with the drug and gives
 * directions ("Amoxicillin 500 mg PO TID x 7 days"), so a lab value such as
 * "A1c 7.2%" or "potassium 4.2 mmol/L" is never mistaken for one.
 */
import { splitByHeadings, type TemplateSection } from './noteTemplate';

/** "listed": the plan names the drug and its directions with no verb. */
export type PrescriptionAction = 'start' | 'continue' | 'change' | 'listed';
export type PrescriptionField = 'directions' | 'quantity' | 'refills';

export interface PrescriptionDraft {
  /** The plan sentence the draft came from, as written. */
  source: string;
  action: PrescriptionAction;
  drug: string;
  strength: string;
  dose: string | null;
  route: string | null;
  frequency: string | null;
  instructions: string | null;
  duration: string | null;
  quantity: string | null;
  refills: string | null;
  /** What a complete prescription needs and the sentence does not say. */
  missing: PrescriptionField[];
  /**
   * True when the fields cannot carry the whole sentence (a formulation, a
   * site, a condition, a second dose step, a maximum dose): the line copied is
   * then the sentence as written.
   */
  asWritten: boolean;
}

const STRENGTH = /\b(\d+(?:\.\d+)?(?:\s?\/\s?\d+(?:\.\d+)?)?\s?(?:mg|mcg|µg|g|mL|ml|units?|IU|mmol|mEq|%)(?:\s?\/\s?(?:mL|ml|dose|actuation|puff|h|hr|24\s?h|day))?)(?![A-Za-z])(?!\s?\/\s?d?L\b)/gi;
const FORMULATION = /^\s*(?:cream|ointment|gel|lotion|solution|drops?|spray|wash|shampoo|foam|patch|eye drops|ear drops)\b/i;
const DOSE = /\b((?:\d+(?:\.\d+)?|one|two|three|half|½)(?:\s?(?:-|to)\s?(?:\d+|two|three|four))?\s?(?:tabs?|tablets?|caps?|capsules?|puffs?|drops?|sprays?|patch(?:es)?|applications?|sachets?|suppositor(?:y|ies)|units?))\b/i;
const ROUTE = /\b(PO|p\.o\.|by mouth|orally|SL|sublingually|IM|intramuscularly|SC|SQ|subcut(?:aneously)?|IV|intravenously|topically|inhaled|by inhalation|PR|rectally|PV|vaginally|intranasally|in each nostril|in (?:the |each |both )?eyes?|in (?:the |each |both )?ears?|transdermally)\b/i;
const FREQUENCY = /\b(once daily|twice daily|three times (?:a day|daily)|four times (?:a day|daily)|once (?:a )?(?:day|week|month)|daily|nightly|at bedtime|in the (?:morning|evening)|every (?:morning|evening|night|other day|\d+(?:\s?-\s?\d+)?\s?(?:hours|hrs|h|days|weeks))|weekly|monthly|q\.?\s?\d+(?:\s?-\s?\d+)?\s?h|qhs|qam|qpm|qod|od|qd|bid|b\.i\.d\.|tid|t\.i\.d\.|qid|q\.i\.d\.)(?![A-Za-z])/i;
const AS_NEEDED = /\b((?:prn|as needed)(?:\s+(?:for\s+)?[a-z][^,.;]*)?)/i;
const WITH_FOOD = /\b(with (?:meals|food|breakfast|supper|dinner)|on an empty stomach|before meals|after meals)\b/i;
const DURATION = /(?:\bfor|\bx|×)\s?(\d+\s?(?:days?|weeks?|months?|d|wks?|mo))\b/i;
const QUANTITY = /\b(?:dispense|disp\.?|quantity|qty|mitte)\s?:?\s?#?\s?(\d+(?:\s?(?:tabs?|tablets?|caps?|capsules?|mL|ml|g|puffs?|inhalers?|units?|patch(?:es)?|bottles?|tubes?|pens?))?)|(?:^|\s)#\s?(\d+)\b/i;
const REFILLS = /\b(no|zero|one|two|three|four|five|six|\d+)\s+(?:refills?|repeats?)\b|\b(?:refills?|repeats?)\s?:?\s?(?:x\s?)?(\d+|none)\b/i;

const START = /\b(start|starting|begin|initiate|commence|prescribe|prescribed|rx|new|take|apply|use|inhale|instil|instill|insert|inject)\b/i;
const CONTINUE = /\b(continue|renew|refill|resume|repeat)\b/i;
const CHANGE = /\b(increase|decrease|reduce|change|switch|adjust|titrate)\b/i;
const VERB_PREFIX = /^.*?\b(?:start|starting|begin|initiate|commence|prescribe|prescribed|rx|new|take|apply|use|inhale|instil|instill|insert|inject|continue|renew|refill|resume|repeat|increase|decrease|reduce|change|switch|adjust|titrate)\b[:\s]*/i;
// Given or administered in clinic, rather than prescribed, is not drafted either.
const NOT_A_PRESCRIPTION = /\b(stop|stopped|stopping|discontinue|discontinued|d\/c|hold|held|holding|avoid|cease|ceased|taper off|allergic|allergy|intoleran\w*|takes|taking|currently on|already on|was on|previously|history of|give|given|administer\w*)\b/i;
const FILLER = /^(?:(?:the|a|an|patient|pt|her|his|their|on|with|trial of|course of|of|to|dose of|from)\s+)+/i;
const NOT_A_DRUG_WORD = /^(?:on|with|and|for|to|from|in|at|monitor|monitoring|check|recheck|review|follow|bp|labs?|blood|pressure|sugars?|levels?|controlled|stable|well|patient|pt|is|was|are|remains?|current|home|dose|doses|today|now)$/i;
const MORE_THAN_ONE_STEP = /\b(then|max(?:imum)?|taper(?:ing)?|until|alternat\w*|followed by|wean(?:ing)?|if|unless|when|only)\b/i;
const NUMBER_WORDS: Record<string, string> = { no: '0', zero: '0', none: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6' };

const PLAN_HEADING = /^[ \t]*(?:assessment\s*(?:and|&)\s*plan|impression\s*(?:and|&|\/)\s*plan|a\s*[/&]\s*p|treatment plan|management plan|plan)[ \t]*:[ \t]*(.*)$/i;
const HEADING_ONLY = /^[ \t]*[A-Z][A-Za-z /&()-]{0,40}:[ \t]*$/;

/**
 * A note written without a template keeps no sections, so its plan is read
 * from the body: the text after a Plan heading, up to the next line that is
 * nothing but a heading. "Rx: amoxicillin …" inside a plan is not one.
 */
function planFromBody(noteText: string): string {
  const out: string[] = [];
  let inPlan = false;
  for (const line of noteText.split('\n')) {
    const plan = PLAN_HEADING.exec(line);
    if (plan) {
      inPlan = true;
      if (plan[1]!.trim()) out.push(plan[1]!);
    } else if (HEADING_ONLY.test(line)) {
      inPlan = false;
    } else if (inPlan) {
      out.push(line);
    }
  }
  return out.join('\n').trim();
}

/** The signed body's plan text: sections whose role is plan, or whose heading says Plan; without sections, the body's Plan. */
export function planText(noteText: string, sections: readonly Pick<TemplateSection, 'heading' | 'role'>[]): string {
  if (!noteText.trim()) return '';
  if (sections.length === 0) return planFromBody(noteText);
  const byRole = sections.filter((s) => s.role === 'plan');
  const chosen = byRole.length > 0 ? byRole : sections.filter((s) => /\bplan\b/i.test(s.heading));
  if (chosen.length === 0) return '';
  const split = splitByHeadings(noteText, sections.map((s) => s.heading));
  return chosen.map((s) => split.sections[s.heading]?.trim() ?? '').filter(Boolean).join('\n');
}

/** Plan statements: lines and bullets, split again at a semicolon or a sentence-ending full stop. */
export function planStatements(plan: string): string[] {
  return plan
    .split(/\n+/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .flatMap((line) => line.split(/;\s*|(?<=[A-Za-z)\]])\.\s+(?=[A-Z])/))
    .map((part) => part.trim().replace(/\.$/, '').trim())
    .filter(Boolean);
}

/** The drug a statement names before its strength; '' when the words do not read as a drug. */
function drugName(beforeStrength: string): string {
  let text = beforeStrength;
  const to = text.toLowerCase().lastIndexOf(' to ');
  if (/\b(switch|change)\b/i.test(text) && to >= 0) {
    // "Switch amlodipine to lisinopril 10 mg" names the new drug after "to";
    // "Change metformin to 1000 mg" changes the dose of the drug before it.
    const tail = text.slice(to + 4).trim();
    text = tail || text.slice(0, to);
  } else if (/\b(increase|decrease|reduce|adjust|titrate)\b/i.test(text)) {
    text = text.replace(/\s+(?:from|to)\b[\s\S]*$/i, '');
  }
  const words = text
    .replace(VERB_PREFIX, '')
    .replace(FILLER, '')
    .replace(/[,:(]+\s*$/, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length < 1 || words.length > 4) return '';
  if (!/^[a-z]/i.test(words[0]!) || words.some((word) => NOT_A_DRUG_WORD.test(word))) return '';
  return words.join(' ');
}

function count(word: string | undefined): string | null {
  if (!word) return null;
  return NUMBER_WORDS[word.toLowerCase()] ?? word;
}

/** One draft for a plan statement that orders a drug with a stated strength; null otherwise. */
export function draftFromStatement(statement: string): PrescriptionDraft | null {
  if (NOT_A_PRESCRIPTION.test(statement)) return null;
  const strengths = [...statement.matchAll(STRENGTH)];
  if (strengths.length === 0) return null;
  // "from 10 mg to 20 mg", "switch A 5 mg to B 10 mg": the strength after "to" is the one prescribed.
  let target = strengths[0]!;
  for (let k = 1; k < strengths.length; k++) {
    const previous = strengths[k - 1]!;
    if (/\bto\b/i.test(statement.slice(previous.index! + previous[0].length, strengths[k]!.index))) target = strengths[k]!;
  }
  const before = statement.slice(0, target.index);
  const after = statement.slice(target.index! + target[0].length);
  if (target[1]!.trim().endsWith('%') && !FORMULATION.test(after)) return null;
  const drug = drugName(before);
  if (!drug) return null;

  const doseMatch = DOSE.exec(after);
  const routeMatch = ROUTE.exec(after);
  const route = routeMatch?.[1] ?? null;
  const frequencyMatch = FREQUENCY.exec(after);
  const frequency = frequencyMatch?.[1] ?? null;
  const asNeededMatch = AS_NEEDED.exec(after);
  const asNeeded = asNeededMatch?.[1]?.trim() ?? null;
  const withFoodMatch = WITH_FOOD.exec(after);
  const withFood = withFoodMatch?.[1] ?? null;
  const durationMatch = DURATION.exec(after);
  const duration = durationMatch?.[1] ?? null;
  const quantityMatch = QUANTITY.exec(after);
  let quantity = quantityMatch ? (quantityMatch[1] ?? quantityMatch[2] ?? null) : null;
  // "once daily, 90 tabs": a count after the directions is how many to dispense.
  let dose = doseMatch?.[1] ?? null;
  if (doseMatch && frequencyMatch && doseMatch.index > frequencyMatch.index) {
    if (!quantity) quantity = dose;
    dose = null;
  }
  const refillMatch = REFILLS.exec(after);
  const refills = refillMatch ? count(refillMatch[1] ?? refillMatch[2]) : null;

  const action: PrescriptionAction = CHANGE.test(before) ? 'change'
    : CONTINUE.test(before) ? 'continue'
    : START.test(before) ? 'start'
    : 'listed';
  // Without a prescribing verb, only "Drug strength directions" reads as an order.
  if (action === 'listed' && (before.trim().toLowerCase() !== drug.toLowerCase() || !(dose || route || frequency || asNeeded || duration || quantity))) return null;

  const instructions = [asNeeded, withFood].filter(Boolean).join(', ') || null;
  // Whatever the fields do not hold would be dropped from the line: a
  // formulation ("cream"), a site, a condition ("if not better"), a second
  // step or a maximum dose. Then the sentence itself is the line.
  let rest = after;
  for (const match of [doseMatch, routeMatch, frequencyMatch, asNeededMatch, withFoodMatch, durationMatch, quantityMatch, refillMatch]) {
    if (match) rest = rest.replace(match[0], ' ');
  }
  const asWritten = MORE_THAN_ONE_STEP.test(after) || rest.split(/[\s,;:.()]+/).some((word) => word !== '' && !/^(?:and|the)$/i.test(word));
  const missing: PrescriptionField[] = [];
  if (!frequency && !asNeeded) missing.push('directions');
  if (!quantity && !duration) missing.push('quantity');
  if (refills === null) missing.push('refills');
  return {
    source: statement,
    action,
    drug,
    strength: target[1]!,
    dose,
    route,
    frequency,
    instructions,
    duration,
    quantity,
    refills,
    missing,
    asWritten,
  };
}

/** Every draftable prescription in the plan, in the plan's order. */
export function draftPrescriptions(
  noteText: string,
  sections: readonly Pick<TemplateSection, 'heading' | 'role'>[],
): PrescriptionDraft[] {
  return planStatements(planText(noteText, sections))
    .map(draftFromStatement)
    .filter((draft): draft is PrescriptionDraft => draft !== null);
}

/** The line a clinician pastes into a prescription writer: stated parts only, in prescribing order. */
export function prescriptionLine(draft: PrescriptionDraft): string {
  if (draft.asWritten) return draft.source;
  const directions = [draft.dose, draft.route, draft.frequency, draft.instructions].filter(Boolean).join(' ');
  return [
    `${draft.drug} ${draft.strength}`,
    directions,
    draft.duration ? `for ${draft.duration}` : '',
    draft.quantity ? `Dispense: ${draft.quantity}` : '',
    draft.refills !== null ? `Refills: ${draft.refills}` : '',
  ].filter(Boolean).join(' — ');
}
