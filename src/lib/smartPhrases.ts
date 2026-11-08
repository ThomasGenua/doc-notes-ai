import { inEnglish, type Translate } from './uiMessages';
/**
 * Smart phrases: a doctor types a short shortcut such as ".htn" in a note and
 * presses Space, Tab or Enter; the shortcut is replaced with saved text.
 *
 * "***" marks a blank the doctor still has to fill in. After an expansion the
 * first blank is selected so typing replaces it, F2 jumps to the next one, and
 * a note that still contains a blank cannot be signed (see unfilledBlanks).
 */

export const BLANK = '***';

export interface SmartPhrase {
  trigger: string;
  expansion: string;
  /** True for the starter phrases that ship with the app. */
  builtIn?: boolean;
  id?: string;
}

const TRIGGER_RE = /^\.[a-z0-9][a-z0-9_-]{0,23}$/;
export const MAX_EXPANSION_LENGTH = 8000;

/** Lower-cases and adds the leading dot, so "HTN" and ".htn" are the same phrase. */
export function normalizeTrigger(raw: string): string {
  const t = raw.trim().toLowerCase();
  return t.startsWith('.') ? t : `.${t}`;
}

/** Why a phrase cannot be saved, or null when it can. */
/** Why a phrase cannot be saved, or null. Pass the screen's `ui` to get it in the doctor's language. */
export function phraseProblem(trigger: string, expansion: string, ui: Translate = inEnglish): string | null {
  const t = normalizeTrigger(trigger);
  if (!TRIGGER_RE.test(t)) {
    return ui('Shortcuts start with a letter or number, use only letters, numbers, - or _, and are at most 24 characters.');
  }
  if (!expansion.trim()) return ui('Add the text this shortcut should expand into.');
  if (expansion.length > MAX_EXPANSION_LENGTH) return ui('Keep the text under {max} characters.', { max: MAX_EXPANSION_LENGTH });
  return null;
}

/** Starter phrases for Canadian primary care. A doctor's own phrase with the same shortcut wins. */
export const STARTER_PHRASES: SmartPhrase[] = [
  {
    trigger: '.normalpe',
    expansion:
      'General: Alert, well-appearing, no acute distress.\n' +
      'HEENT: Normocephalic. Pupils equal and reactive. TMs clear. Oropharynx clear.\n' +
      'Neck: Supple, no lymphadenopathy.\n' +
      'CVS: Normal S1 S2, no murmurs.\n' +
      'Resp: Clear to auscultation bilaterally, no wheezes or crackles.\n' +
      'Abdo: Soft, non-tender, no organomegaly.\n' +
      'Ext: No edema.',
  },
  {
    trigger: '.ros',
    expansion:
      'ROS: Denies fever, chills, weight loss, chest pain, shortness of breath, abdominal pain, ' +
      'change in bowel or bladder habits. Otherwise negative except as noted in HPI.',
  },
  {
    trigger: '.htn',
    expansion:
      'Hypertension follow-up.\n' +
      'Home BP readings: ***\n' +
      'Office BP: ***\n' +
      'Medications reviewed, adherence: ***\n' +
      'Plan: Continue current regimen. Lifestyle counselling (sodium, activity, alcohol). ' +
      'Labs: creatinine, eGFR, electrolytes, urine ACR as due. Follow up in *** months.',
  },
  {
    trigger: '.dm2',
    expansion:
      'Type 2 diabetes follow-up.\n' +
      'Last A1c: *** (date ***)\n' +
      'Home glucose: ***\n' +
      'Hypoglycaemia: ***\n' +
      'Foot exam: ***\n' +
      'Eye exam up to date: ***\n' +
      'Plan: Continue current therapy. A1c every 3 months until at target. ' +
      'Annual eGFR and urine ACR. Statin and vaccinations reviewed. Follow up in *** months.',
  },
  {
    trigger: '.uri',
    expansion:
      'Viral upper respiratory infection, *** days of symptoms. No red flags.\n' +
      'Plan: Supportive care, fluids, rest. Antibiotics not indicated. ' +
      'Return if fever beyond 3 days, shortness of breath, or worsening after initial improvement.',
  },
  {
    trigger: '.wellbaby',
    expansion:
      'Well-baby visit, age ***.\n' +
      'Growth: weight ***, length ***, head circumference *** (plotted on WHO charts).\n' +
      'Feeding: ***\n' +
      'Development: ***\n' +
      'Rourke Baby Record reviewed. Immunizations per provincial schedule: ***\n' +
      'Anticipatory guidance given: safe sleep, car seat, vitamin D.',
  },
  {
    trigger: '.fu',
    expansion: 'Follow up in *** weeks, sooner if symptoms worsen or new concerns arise.',
  },
];

/** Starter phrases with the doctor's own merged over them, sorted by shortcut. */
export function mergePhrases(own: SmartPhrase[], starters: SmartPhrase[] = STARTER_PHRASES): SmartPhrase[] {
  const byTrigger = new Map<string, SmartPhrase>();
  for (const p of starters) byTrigger.set(normalizeTrigger(p.trigger), { ...p, builtIn: true });
  for (const p of own) byTrigger.set(normalizeTrigger(p.trigger), { ...p, trigger: normalizeTrigger(p.trigger), builtIn: false });
  return [...byTrigger.values()].sort((a, b) => a.trigger.localeCompare(b.trigger));
}

export interface Expansion {
  /** The full text after expanding. */
  text: string;
  /** Where to put the selection afterwards: the first blank, or just after the inserted text. */
  selectionStart: number;
  selectionEnd: number;
}

/**
 * If the word just before the caret is a known shortcut, returns the text with
 * it replaced. A shortcut only counts at the start of the text or after
 * whitespace, so "e.g.htn" or a decimal like "1.5" never expands.
 */
export function expandAtCaret(
  text: string,
  caret: number,
  phrases: SmartPhrase[],
  suffix = '',
): Expansion | null {
  const before = text.slice(0, caret);
  const match = /(^|\s)(\.[A-Za-z0-9][A-Za-z0-9_-]{0,23})$/.exec(before);
  if (!match) return null;
  const typed = match[2];
  const phrase = phrases.find((p) => normalizeTrigger(p.trigger) === typed.toLowerCase());
  if (!phrase) return null;
  const start = caret - typed.length;
  const inserted = phrase.expansion + suffix;
  const next = text.slice(0, start) + inserted + text.slice(caret);
  const blank = nextBlank(phrase.expansion, 0);
  if (blank) {
    return { text: next, selectionStart: start + blank.start, selectionEnd: start + blank.end };
  }
  const end = start + inserted.length;
  return { text: next, selectionStart: end, selectionEnd: end };
}

/**
 * A blank is a free-standing "***". Touching a letter or another "*" it is
 * markdown emphasis ("***important***"), which a pasted or AI-written note may
 * contain, and must not stop a note from being signed.
 */
const BLANK_RE = /(?<![*\p{L}\p{N}])\*\*\*(?![*\p{L}\p{N}])/gu;

function blankPositions(text: string): number[] {
  if (!text) return [];
  return [...text.matchAll(BLANK_RE)].map((m) => m.index ?? 0);
}

/** The next "***" at or after `from`, wrapping to the top; null when none is left. */
export function nextBlank(text: string, from: number): { start: number; end: number } | null {
  const all = blankPositions(text);
  if (!all.length) return null;
  const at = all.find((p) => p >= from) ?? all[0];
  return { start: at, end: at + BLANK.length };
}

/** How many "***" blanks are still in the text. A note with any cannot be signed. */
export function unfilledBlanks(text: string): number {
  return blankPositions(text).length;
}
