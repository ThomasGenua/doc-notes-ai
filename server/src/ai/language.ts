/** Optional transcription hints. The product normally sends no hint so the
 * provider detects the spoken language automatically. */

/**
 * ISO-639-1 codes accepted for the spoken language, plus `yue` and `haw` which
 * the model names in ISO-639-3. This is the transcription model's own list —
 * not an aspiration, and not padded with languages that would be silently
 * ignored.
 */
const SUPPORTED_LANGUAGE_CODES: ReadonlySet<string> = new Set([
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
