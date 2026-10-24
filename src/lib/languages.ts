/**
 * The languages offered in the scribe's two pickers.
 *
 * The codes are owned by the server (server/src/ai/language.ts), because the
 * server is what rejects an unsupported one. The labels are owned here, because
 * only the picker needs them. src/lib/languages.test.ts asserts the two agree
 * on the set of codes, so a language a clinician can select is never one the
 * server will refuse — a picker offering a language that then 400s is worse
 * than a shorter picker.
 *
 * The endonym is present only where it is worth showing and I am confident it
 * is right. A clinician scanning for their language finds "Français" faster
 * than "French", but a wrong endonym is worse than none, so the field is
 * optional rather than filled in for all 99 for the sake of symmetry.
 */

export interface LanguageOption {
  /** ISO-639-1, or -3 for yue and haw, matching the transcription model. */
  code: string;
  /** English name, as used in the note-language instruction sent to the model. */
  label: string;
  /** Name in the language itself, where known. */
  endonym?: string;
}

// An encounter mode, never a note-output language or a model language code.
export const MIXED_LANGUAGE = 'mul';

/**
 * Listed first in the picker.
 *
 * Chosen from the languages most spoken in Canadian and US primary care rather
 * than by number of speakers worldwide — this list exists to save a clinician
 * scrolling, so it should reflect who is actually in the waiting room.
 */
export const COMMON_LANGUAGE_CODES: readonly string[] = [
  'en', 'fr', 'zh', 'yue', 'pa', 'es', 'ar', 'tl', 'ur', 'fa', 'pt', 'ru', 'ko', 'vi', 'hi', 'ta',
] as const;

export const LANGUAGES: readonly LanguageOption[] = [
  { code: 'af', label: 'Afrikaans', endonym: 'Afrikaans' },
  { code: 'am', label: 'Amharic', endonym: 'አማርኛ' },
  { code: 'ar', label: 'Arabic', endonym: 'العربية' },
  { code: 'as', label: 'Assamese' },
  { code: 'az', label: 'Azerbaijani', endonym: 'Azərbaycan dili' },
  { code: 'ba', label: 'Bashkir' },
  { code: 'be', label: 'Belarusian', endonym: 'Беларуская' },
  { code: 'bg', label: 'Bulgarian', endonym: 'Български' },
  { code: 'bn', label: 'Bengali', endonym: 'বাংলা' },
  { code: 'bo', label: 'Tibetan' },
  { code: 'br', label: 'Breton' },
  { code: 'bs', label: 'Bosnian', endonym: 'Bosanski' },
  { code: 'ca', label: 'Catalan', endonym: 'Català' },
  { code: 'cs', label: 'Czech', endonym: 'Čeština' },
  { code: 'cy', label: 'Welsh', endonym: 'Cymraeg' },
  { code: 'da', label: 'Danish', endonym: 'Dansk' },
  { code: 'de', label: 'German', endonym: 'Deutsch' },
  { code: 'el', label: 'Greek', endonym: 'Ελληνικά' },
  { code: 'en', label: 'English', endonym: 'English' },
  { code: 'es', label: 'Spanish', endonym: 'Español' },
  { code: 'et', label: 'Estonian', endonym: 'Eesti' },
  { code: 'eu', label: 'Basque', endonym: 'Euskara' },
  { code: 'fa', label: 'Persian', endonym: 'فارسی' },
  { code: 'fi', label: 'Finnish', endonym: 'Suomi' },
  { code: 'fo', label: 'Faroese', endonym: 'Føroyskt' },
  { code: 'fr', label: 'French', endonym: 'Français' },
  { code: 'gl', label: 'Galician', endonym: 'Galego' },
  { code: 'gu', label: 'Gujarati', endonym: 'ગુજરાતી' },
  { code: 'ha', label: 'Hausa' },
  { code: 'haw', label: 'Hawaiian', endonym: 'ʻŌlelo Hawaiʻi' },
  { code: 'he', label: 'Hebrew', endonym: 'עברית' },
  { code: 'hi', label: 'Hindi', endonym: 'हिन्दी' },
  { code: 'hr', label: 'Croatian', endonym: 'Hrvatski' },
  { code: 'ht', label: 'Haitian Creole', endonym: 'Kreyòl ayisyen' },
  { code: 'hu', label: 'Hungarian', endonym: 'Magyar' },
  { code: 'hy', label: 'Armenian', endonym: 'Հայերեն' },
  { code: 'id', label: 'Indonesian', endonym: 'Bahasa Indonesia' },
  { code: 'is', label: 'Icelandic', endonym: 'Íslenska' },
  { code: 'it', label: 'Italian', endonym: 'Italiano' },
  { code: 'ja', label: 'Japanese', endonym: '日本語' },
  { code: 'jw', label: 'Javanese', endonym: 'Basa Jawa' },
  { code: 'ka', label: 'Georgian', endonym: 'ქართული' },
  { code: 'kk', label: 'Kazakh', endonym: 'Қазақ тілі' },
  { code: 'km', label: 'Khmer', endonym: 'ភាសាខ្មែរ' },
  { code: 'kn', label: 'Kannada', endonym: 'ಕನ್ನಡ' },
  { code: 'ko', label: 'Korean', endonym: '한국어' },
  { code: 'la', label: 'Latin' },
  { code: 'lb', label: 'Luxembourgish', endonym: 'Lëtzebuergesch' },
  { code: 'ln', label: 'Lingala' },
  { code: 'lo', label: 'Lao', endonym: 'ລາວ' },
  { code: 'lt', label: 'Lithuanian', endonym: 'Lietuvių' },
  { code: 'lv', label: 'Latvian', endonym: 'Latviešu' },
  { code: 'mg', label: 'Malagasy' },
  { code: 'mi', label: 'Maori', endonym: 'Te Reo Māori' },
  { code: 'mk', label: 'Macedonian', endonym: 'Македонски' },
  { code: 'ml', label: 'Malayalam', endonym: 'മലയാളം' },
  { code: 'mn', label: 'Mongolian', endonym: 'Монгол' },
  { code: 'mr', label: 'Marathi', endonym: 'मराठी' },
  { code: 'ms', label: 'Malay', endonym: 'Bahasa Melayu' },
  { code: 'mt', label: 'Maltese', endonym: 'Malti' },
  { code: 'my', label: 'Burmese', endonym: 'မြန်မာ' },
  { code: 'ne', label: 'Nepali', endonym: 'नेपाली' },
  { code: 'nl', label: 'Dutch', endonym: 'Nederlands' },
  { code: 'nn', label: 'Norwegian Nynorsk', endonym: 'Nynorsk' },
  { code: 'no', label: 'Norwegian', endonym: 'Norsk' },
  { code: 'oc', label: 'Occitan' },
  { code: 'pa', label: 'Punjabi', endonym: 'ਪੰਜਾਬੀ' },
  { code: 'pl', label: 'Polish', endonym: 'Polski' },
  { code: 'ps', label: 'Pashto', endonym: 'پښتو' },
  { code: 'pt', label: 'Portuguese', endonym: 'Português' },
  { code: 'ro', label: 'Romanian', endonym: 'Română' },
  { code: 'ru', label: 'Russian', endonym: 'Русский' },
  { code: 'sa', label: 'Sanskrit', endonym: 'संस्कृतम्' },
  { code: 'sd', label: 'Sindhi', endonym: 'سنڌي' },
  { code: 'si', label: 'Sinhala', endonym: 'සිංහල' },
  { code: 'sk', label: 'Slovak', endonym: 'Slovenčina' },
  { code: 'sl', label: 'Slovenian', endonym: 'Slovenščina' },
  { code: 'sn', label: 'Shona', endonym: 'ChiShona' },
  { code: 'so', label: 'Somali', endonym: 'Soomaali' },
  { code: 'sq', label: 'Albanian', endonym: 'Shqip' },
  { code: 'sr', label: 'Serbian', endonym: 'Српски' },
  { code: 'su', label: 'Sundanese', endonym: 'Basa Sunda' },
  { code: 'sv', label: 'Swedish', endonym: 'Svenska' },
  { code: 'sw', label: 'Swahili', endonym: 'Kiswahili' },
  { code: 'ta', label: 'Tamil', endonym: 'தமிழ்' },
  { code: 'te', label: 'Telugu', endonym: 'తెలుగు' },
  { code: 'tg', label: 'Tajik', endonym: 'Тоҷикӣ' },
  { code: 'th', label: 'Thai', endonym: 'ไทย' },
  { code: 'tk', label: 'Turkmen', endonym: 'Türkmençe' },
  { code: 'tl', label: 'Tagalog', endonym: 'Tagalog' },
  { code: 'tr', label: 'Turkish', endonym: 'Türkçe' },
  { code: 'tt', label: 'Tatar', endonym: 'Татарча' },
  { code: 'uk', label: 'Ukrainian', endonym: 'Українська' },
  { code: 'ur', label: 'Urdu', endonym: 'اردو' },
  { code: 'uz', label: 'Uzbek', endonym: 'Oʻzbekcha' },
  { code: 'vi', label: 'Vietnamese', endonym: 'Tiếng Việt' },
  { code: 'yi', label: 'Yiddish', endonym: 'ייִדיש' },
  { code: 'yo', label: 'Yoruba', endonym: 'Yorùbá' },
  { code: 'yue', label: 'Cantonese', endonym: '粵語' },
  { code: 'zh', label: 'Chinese', endonym: '中文' },
] as const;

const BY_CODE = new Map(LANGUAGES.map((l) => [l.code, l]));

/** How a language is written in a picker or on a note. */
export function languageLabel(code: string | null | undefined): string {
  if (!code) return 'Auto-detect';
  const option = BY_CODE.get(code);
  if (!option) return code;
  return option.endonym && option.endonym !== option.label
    ? `${option.label} — ${option.endonym}`
    : option.label;
}

/** True for a code the server will accept. */
export function isSupportedLanguage(code: string): boolean {
  return BY_CODE.has(code);
}

/**
 * The list split into the shortlist and the rest, each alphabetical by English
 * name, so a picker can group them without knowing the policy.
 */
export function groupedLanguages(): { common: LanguageOption[]; rest: LanguageOption[] } {
  const common = COMMON_LANGUAGE_CODES.map((code) => BY_CODE.get(code)).filter(
    (l): l is LanguageOption => Boolean(l),
  );
  const commonCodes = new Set(common.map((l) => l.code));
  const rest = LANGUAGES.filter((l) => !commonCodes.has(l.code)).slice().sort((a, b) =>
    a.label.localeCompare(b.label),
  );
  return { common, rest };
}
