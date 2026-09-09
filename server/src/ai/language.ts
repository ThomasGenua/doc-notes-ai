/**
 * What language the encounter was spoken in, and what language the note is
 * written in — which are not the same question.
 *
 * Nothing used to select either. Transcription was sent with no language hint,
 * so the model guessed from the audio, and the note prompt was English-only, so
 * a consultation held in French came back as an English note or as an
 * unpredictable mixture. For a product sold into Canada that is not an edge
 * case, and for a clinic serving newcomers it is the ordinary case.
 *
 * The two are separated deliberately. A clinician in Montreal may take a
 * history in Arabic or Mandarin and still need the chart in French, because the
 * chart is a legal record read by colleagues and regulators. Forcing the note
 * to match the audio would make the feature unusable for exactly the clinics
 * that need it most.
 *
 * The codes are the set the transcription model accepts. The labels live on the
 * client (src/lib/languages.ts) because only the picker needs them;
 * src/lib/languages.test.ts asserts the two agree on the codes, so a language
 * offered in the UI can never be one the server rejects.
 */

/**
 * ISO-639-1 codes accepted for the spoken language, plus `yue` and `haw` which
 * the model names in ISO-639-3. This is the transcription model's own list —
 * not an aspiration, and not padded with languages that would be silently
 * ignored.
 */
export const SUPPORTED_LANGUAGE_CODES: ReadonlySet<string> = new Set([
  'af', 'am', 'ar', 'as', 'az', 'ba', 'be', 'bg', 'bn', 'bo', 'br', 'bs',
  'ca', 'cs', 'cy', 'da', 'de', 'el', 'en', 'es', 'et', 'eu', 'fa', 'fi',
  'fo', 'fr', 'gl', 'gu', 'ha', 'haw', 'he', 'hi', 'hr', 'ht', 'hu', 'hy',
  'id', 'is', 'it', 'ja', 'jw', 'ka', 'kk', 'km', 'kn', 'ko', 'la', 'lb',
  'ln', 'lo', 'lt', 'lv', 'mg', 'mi', 'mk', 'ml', 'mn', 'mr', 'ms', 'mt',
  'my', 'ne', 'nl', 'nn', 'no', 'oc', 'pa', 'pl', 'ps', 'pt', 'ro', 'ru',
  'sa', 'sd', 'si', 'sk', 'sl', 'sn', 'so', 'sq', 'sr', 'su', 'sv', 'sw',
  'ta', 'te', 'tg', 'th', 'tk', 'tl', 'tr', 'tt', 'uk', 'ur', 'uz', 'vi',
  'yi', 'yo', 'yue', 'zh',
]);

/**
 * English names, used only to word the note-language instruction.
 *
 * A bare code in a prompt is unreliable — "write the note in pa" is not an
 * instruction a model follows well — so the name is sent instead. Absent from
 * this map means the code is accepted for transcription but cannot be asked
 * for as a note language, which `noteLanguageName` reports rather than
 * quietly ignoring.
 */
const LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  af: 'Afrikaans', am: 'Amharic', ar: 'Arabic', as: 'Assamese', az: 'Azerbaijani',
  ba: 'Bashkir', be: 'Belarusian', bg: 'Bulgarian', bn: 'Bengali', bo: 'Tibetan',
  br: 'Breton', bs: 'Bosnian', ca: 'Catalan', cs: 'Czech', cy: 'Welsh',
  da: 'Danish', de: 'German', el: 'Greek', en: 'English', es: 'Spanish',
  et: 'Estonian', eu: 'Basque', fa: 'Persian', fi: 'Finnish', fo: 'Faroese',
  fr: 'French', gl: 'Galician', gu: 'Gujarati', ha: 'Hausa', haw: 'Hawaiian',
  he: 'Hebrew', hi: 'Hindi', hr: 'Croatian', ht: 'Haitian Creole', hu: 'Hungarian',
  hy: 'Armenian', id: 'Indonesian', is: 'Icelandic', it: 'Italian', ja: 'Japanese',
  jw: 'Javanese', ka: 'Georgian', kk: 'Kazakh', km: 'Khmer', kn: 'Kannada',
  ko: 'Korean', la: 'Latin', lb: 'Luxembourgish', ln: 'Lingala', lo: 'Lao',
  lt: 'Lithuanian', lv: 'Latvian', mg: 'Malagasy', mi: 'Maori', mk: 'Macedonian',
  ml: 'Malayalam', mn: 'Mongolian', mr: 'Marathi', ms: 'Malay', mt: 'Maltese',
  my: 'Burmese', ne: 'Nepali', nl: 'Dutch', nn: 'Norwegian Nynorsk', no: 'Norwegian',
  oc: 'Occitan', pa: 'Punjabi', pl: 'Polish', ps: 'Pashto', pt: 'Portuguese',
  ro: 'Romanian', ru: 'Russian', sa: 'Sanskrit', sd: 'Sindhi', si: 'Sinhala',
  sk: 'Slovak', sl: 'Slovenian', sn: 'Shona', so: 'Somali', sq: 'Albanian',
  sr: 'Serbian', su: 'Sundanese', sv: 'Swedish', sw: 'Swahili', ta: 'Tamil',
  te: 'Telugu', tg: 'Tajik', th: 'Thai', tk: 'Turkmen', tl: 'Tagalog',
  tr: 'Turkish', tt: 'Tatar', uk: 'Ukrainian', ur: 'Urdu', uz: 'Uzbek',
  vi: 'Vietnamese', yi: 'Yiddish', yo: 'Yoruba', yue: 'Cantonese', zh: 'Chinese',
};

/** Every accepted code, for the client's cross-boundary check. */
export function supportedLanguageCodes(): string[] {
  return [...SUPPORTED_LANGUAGE_CODES].sort();
}

/**
 * Validates a spoken-language code off a request.
 *
 * `null` with no error means "let the model detect it", which stays the
 * default: a wrong hint is worse than no hint, because it makes the model
 * transcribe confidently into the wrong language rather than working it out.
 */
export function readLanguage(raw: unknown): { code: string | null; error: string | null } {
  if (raw === undefined || raw === null || raw === '' || raw === 'auto') {
    return { code: null, error: null };
  }
  if (typeof raw !== 'string') return { code: null, error: 'language must be a string' };

  const code = raw.trim().toLowerCase();
  if (!SUPPORTED_LANGUAGE_CODES.has(code)) {
    return { code: null, error: `unsupported language: ${raw}` };
  }
  return { code, error: null };
}

/** Mixed-language recording deliberately omits the upstream single-language hint. */
export function readSpokenLanguage(raw: unknown): { code: string | null; mixed: boolean; error: string | null } {
  if (typeof raw === 'string' && raw.trim().toLowerCase() === 'mul') return { code: null, mixed: true, error: null };
  return { ...readLanguage(raw), mixed: false };
}

/** The English name to put in a prompt, or an error if it cannot be named. */
export function noteLanguageName(raw: unknown): { name: string | null; error: string | null } {
  const { code, error } = readLanguage(raw);
  if (error) return { name: null, error };
  if (!code) return { name: null, error: null };

  const name = LANGUAGE_NAMES[code];
  if (!name) return { name: null, error: `cannot write a note in ${code}` };
  return { name, error: null };
}

/**
 * The clause that fixes the note's language, or '' to leave it to the model.
 *
 * Says "regardless of the language spoken" explicitly because the transcript
 * itself is the strongest signal in the context window, and without this the
 * model follows it.
 */
export function languageSpec(body: Record<string, any>): string {
  const { name } = noteLanguageName(body.noteLanguage);
  if (!name) return '';
  return (
    `\n\nWrite the entire note in ${name}, regardless of the language spoken in the transcript. ` +
    `Keep drug names, and any measurement written as a number and unit, exactly as recorded. ` +
    `Do not translate a quoted phrase where the exact wording is clinically relevant — give it as said, ` +
    `with a ${name} gloss in brackets.`
  );
}

/** Shared by every spec that accepts a note language. */
export function validateLanguageBody(body: Record<string, any>): string | null {
  return noteLanguageName(body.noteLanguage).error;
}
