/** Conservative, local parsing of documented timing, never a clinical deadline.
 * Full-string matches deliberately leave negations, conditions, ranges and
 * alternatives to the clinician. Language is the note's, not the UI's.
 */
export type DocumentedInterval = { amount: number; unit: 'days' | 'weeks' | 'months' | 'years' };

const WORDS: Record<string, number> = {};
[
  ['a', 'an', 'one', 'un', 'une', 'uno', 'una', 'um', 'uma'],
  ['two', 'deux', 'dos', 'dois', 'duas', 'due'],
  ['three', 'trois', 'tres', 'tre'], ['four', 'quatre', 'cuatro', 'quatro', 'quattro'],
  ['five', 'cinq', 'cinco', 'cinque'], ['six', 'seis', 'sei'],
  ['seven', 'sept', 'siete', 'sete', 'sette'], ['eight', 'huit', 'ocho', 'oito', 'otto'],
  ['nine', 'neuf', 'nueve', 'nove'], ['ten', 'dix', 'diez', 'dez', 'dieci'],
  ['eleven', 'onze', 'once', 'undici'], ['twelve', 'douze', 'doce', 'doze', 'dodici'],
].forEach((words, index) => words.forEach(word => { WORDS[word] = index + 1; }));

const UNITS: Record<string, DocumentedInterval['unit']> = {};
const aliases: Record<DocumentedInterval['unit'], string[]> = {
  days: ['day', 'days', 'jour', 'jours', 'dia', 'dias', 'giorno', 'giorni', '天', '日', '日間'],
  weeks: ['week', 'weeks', 'semaine', 'semaines', 'semana', 'semanas', 'settimana', 'settimane', '周', '週', '星期', '週間'],
  months: ['month', 'months', 'mois', 'mes', 'meses', 'mese', 'mesi', '个月', '個月', 'か月', 'ヶ月', 'カ月', '箇月'],
  years: ['year', 'years', 'an', 'ans', 'annee', 'annees', 'ano', 'anos', 'anno', 'anni', '年', '年間'],
};
Object.entries(aliases).forEach(([unit, words]) => words.forEach(word => { UNITS[word] = unit as DocumentedInterval['unit']; }));

function amountOf(word: string): number {
  if (WORDS[word]) return WORDS[word];
  if (/^\d{1,3}$/.test(word)) return Number(word);
  const digits: Record<string, number> = { 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (digits[word]) return digits[word];
  const tens = word.match(/^([一二三四五六七八九])?十([一二三四五六七八九])?$/);
  return tens ? (tens[1] ? digits[tens[1]] : 1) * 10 + (tens[2] ? digits[tens[2]] : 0) : NaN;
}

export function readDocumentedInterval(raw: string): DocumentedInterval | null {
  const text = raw.normalize('NFKC').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/[.!。]$/, '').trim();
  const today = ['today', "aujourd'hui", 'aujourd’hui', 'hoy', 'hoje', 'oggi', '今天', '今日'];
  const tomorrow = ['tomorrow', 'demain', 'manana', 'amanha', 'domani', '明天', '明日'];
  if (today.includes(text)) return { amount: 0, unit: 'days' };
  if (tomorrow.includes(text)) return { amount: 1, unit: 'days' };
  // A short allowlist of timing prefixes. Do not scan arbitrary prose for a
  // matching substring: "not in two weeks" must never produce a suggestion.
  const latin = text.match(/^(?:(?:review|recheck|follow[ -]?up|controle|revoir|revision|revisar|retour|retorno|rivalutazione)\s+)?(?:(?:in|dans|en|em|tra|fra|dopo|apres|dentro de|daqui a)\s+)?([a-z]+|\d{1,3})[ -]+([a-z]+)$/);
  const eastAsian = text.match(/^(\d{1,3}|[一二两兩三四五六七八九十]+)\s*(天|日間?|周|週|星期|週間|个月|個月|か月|ヶ月|カ月|箇月|年|年間)(?:后|後)$/);
  const match = latin ?? eastAsian;
  if (!match || !UNITS[match[2]]) return null;
  const amount = amountOf(match[1]);
  if (!Number.isInteger(amount) || amount < 1 || amount > 365) return null;
  return { amount, unit: UNITS[match[2]] };
}
