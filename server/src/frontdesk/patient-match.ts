/**
 * How the front desk compares what somebody typed with what is on file: names
 * without accents, capitals and punctuation, dates of birth in the ways people
 * write them, and health cards without their version letters.
 *
 * "cote" has to find Côté, and "obrien" has to find O’Brien. A search that comes
 * back empty is how a patient is registered a second time, with a second chart
 * that has none of the first one's allergies or history.
 *
 * Reads nothing. A stored name is folded by the database with the same table
 * (FOLD_FROM and FOLD_TO, given to SQL `translate`), so both sides agree and no
 * extension has to be installed for it.
 */

const MARKS = /\p{M}/gu;

/** Letters that Unicode does not take apart into a plain letter and a mark. */
const PLAIN_LETTERS: Record<string, string> = {
  Ø: 'O', ø: 'o', Đ: 'D', đ: 'd', Ð: 'D', ð: 'd', Ł: 'L', ł: 'l', ı: 'i', Ħ: 'H', ħ: 'h', Ŧ: 'T', ŧ: 't',
};
/** Written between the parts of a name, and read as the space between two words: Saint-Jean. */
const JOINERS = '-\u2010\u2011\u2012\u2013\u2014';
/** Written inside a name, and left out of it: O’Brien, St. Pierre. */
const DROPPED = "'\u2018\u2019\u02bc`\u00b4.,";

function foldTable(): { from: string; to: string } {
  let from = '';
  let to = '';
  // The accented Latin letters, and the block Vietnamese names are written in.
  for (const [first, last] of [[0x00c0, 0x024f], [0x1e00, 0x1eff]] as const) {
    for (let code = first; code <= last; code += 1) {
      const letter = String.fromCharCode(code);
      const plain = PLAIN_LETTERS[letter] ?? letter.normalize('NFD').replace(MARKS, '');
      if (plain !== letter && /^[A-Za-z]$/.test(plain)) {
        from += letter;
        to += plain;
      }
    }
  }
  for (const joiner of JOINERS) {
    from += joiner;
    to += ' ';
  }
  // Last, because SQL `translate` deletes a character that has no counterpart:
  // the punctuation, and accents stored as separate marks (a name typed on a Mac).
  from += DROPPED;
  for (let code = 0x0300; code <= 0x036f; code += 1) from += String.fromCharCode(code);
  return { from, to };
}

const table = foldTable();
export const FOLD_FROM = table.from;
export const FOLD_TO = table.to;
const FOLDED = new Map([...FOLD_FROM].map((letter, index) => [letter, FOLD_TO.charAt(index)]));

/** A name as a search compares it: "Côté-O’Brien" is "cote obrien". */
export function foldName(text: string): string {
  return [...text].map((letter) => FOLDED.get(letter) ?? letter).join('').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** A name as two charts are compared: the folded name, and spaces do not count either. */
export function nameKey(text: string): string {
  return foldName(text).replace(/ /g, '');
}

/**
 * The same two, for a stored name in SQL. `from` and `to` are the parameters
 * FOLD_FROM and FOLD_TO are bound to, as `$6`. `name` is a column expression
 * written in the code, never something a request sent. A name of plain letters
 * has nothing to translate, and most are: going through the table for each of
 * them is what would make a search of a long list slow.
 */
export const sqlFoldedName = (name: string, from: string, to: string) =>
  `(CASE WHEN (${name}) ~ '[^A-Za-z ]' THEN lower(translate((${name}), ${from}::text, ${to}::text)) ELSE lower(${name}) END)`;
export const sqlNameKey = (name: string, from: string, to: string) => `replace(${sqlFoldedName(name, from, to)}, ' ', '')`;

/**
 * The days a typed search can mean, as yyyy-mm-dd: 1988-07-09, 1988/7/9 and
 * 19880709, and 09/07/1988 read both ways round, because a clinic hears it
 * both ways and the name beside each result settles which was meant.
 */
export function birthDatesIn(text: string): string[] {
  const typed = text.trim();
  const found = new Set<string>();
  const add = (year: number, month: number, day: number) => {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (year >= 1900 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) {
      found.add(date.toISOString().slice(0, 10));
    }
  };
  const yearFirst = /^(\d{4})[-/. ](\d{1,2})[-/. ](\d{1,2})$/.exec(typed) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(typed);
  if (yearFirst) add(Number(yearFirst[1]), Number(yearFirst[2]), Number(yearFirst[3]));
  const yearLast = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})$/.exec(typed);
  if (yearLast) {
    add(Number(yearLast[3]), Number(yearLast[1]), Number(yearLast[2]));
    add(Number(yearLast[3]), Number(yearLast[2]), Number(yearLast[1]));
  }
  return [...found];
}

/**
 * A health card as two cards are compared. An Ontario card has a version code
 * of up to two letters after its ten digits, and a reissued card has a new one:
 * the ten digits are the patient.
 */
export function cardKey(card: string): string {
  const plain = card.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[0-9]{10}[A-Z]{0,2}$/.test(plain) ? plain.slice(0, 10) : plain;
}

/** The same, for the stored column (patients_health_card_shape: capitals and digits only). */
export const SQL_CARD_KEY = `(CASE WHEN health_card_number ~ '^[0-9]{10}[A-Z]{0,2}$' THEN left(health_card_number, 10) ELSE health_card_number END)`;
