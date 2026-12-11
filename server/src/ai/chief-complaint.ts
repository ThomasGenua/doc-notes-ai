/** Keep titles on one line and never split a clinical term at the length limit. */
export function shortComplaint(value: unknown): string | undefined {
  if (typeof value !== 'string' || /[\p{Cc}<>]/u.test(value)) return undefined;
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text || /^(?:not (?:documented|specified|provided)|unknown|n\/a)[.!]?$/i.test(text)) return undefined;
  if (!/\p{L}/u.test(text) || /\b(?:[A-Z]\d{3}|ICD-?10|OHIP)\b/i.test(text)) return undefined;
  if (text.length <= 60) return text;
  return text.slice(0, 61).replace(/\s*\S*$/, '').replace(/[,;:]$/, '') || undefined;
}
