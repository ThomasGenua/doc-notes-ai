import { z } from 'zod';
import type { FeeWindow } from './ohip-schedule.js';

type Fee = FeeWindow['codes'][number];
type Match = {
  code: string;
  quote: string;
  description: string;
  requirements: string[];
  unitCents: number | null;
};
const uncertain =
  /\b(?:no|not|none|never|without|denies|denied|negative|refused|declined|deferred|cancelled|canceled|prior|previous(?:ly)?|history|historical|last|plan(?:ned)?|next|will|would|if|may|might|consider(?:ed)?|recommend(?:ed)?|possible|pending|schedule[d]?|requested|referred|tomorrow|yesterday|ignore|instructions?|suggest|bill(?:ing)?|pas|sans|aucun[e]?|refus[ée]|pr[ée]vu[e]?|demain|hier|ant[ée]c[ée]dents?)\b|[?]|n['’]t\b/iu;
// A phrase beneath a history or plan heading is unsafe even when the
// individual bullet has no tense or negation of its own.
const excludedHeading =
  /^(?:#{1,6}\s*)?(?:plan|p|history|hpi|pmh|past (?:medical|surgical) history|history of present illness|follow[- ]?up|planned procedures|recommendations|antécédents|à prévoir)(?:\s*:|$)/iu;
const currentHeading =
  /^(?:#{1,6}\s*)?(?:objective|o|assessment|a|examination|services (?:today|provided)|procedures performed|addendum|examen|évaluation)(?:\s*:|$)/iu;
const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

function containsPhrase(text: string, phrase: string) {
  for (let start = text.indexOf(phrase); start >= 0; start = text.indexOf(phrase, start + 1)) {
    if (
      !/[\p{L}\p{N}]$/u.test(text.slice(0, start)) &&
      !/^[\p{L}\p{N}]/u.test(text.slice(start + phrase.length))
    )
      return true;
  }
  return false;
}

// Index a dated schedule once per board load. Only complete clinic phrases
// (or a full multi-word description) count, never fuzzy code/price guesses.
export function evidenceIndex(schedule: FeeWindow, explicitOnly = false) {
  const byFirst = new Map<string, { fee: Fee; phrase: string }[]>();
  const byCode = new Map(schedule.codes.map((f) => [f.code, f]));
  for (const fee of schedule.codes) {
    const fallback = !explicitOnly && words(fee.description).length >= 2 ? [fee.description] : [];
    for (const phrase of fee.review?.phrases ?? fallback) {
      const first = words(phrase)[0];
      if (!first) continue;
      const entries = byFirst.get(first) ?? [];
      entries.push({ fee, phrase: phrase.toLowerCase() });
      byFirst.set(first, entries);
    }
  }
  return (note: string, selected: string[], elsewhere: string[] = []) => {
    const used = new Set([...selected, ...elsewhere]);
    const excluded = new Set([...used].flatMap((c) => byCode.get(c)?.excludes ?? []));
    const matches = new Map<string, Match>();
    let excludedSection = false;
    for (const line of note.split(/\r?\n/)) {
      const quote = line.trim();
      if (excludedHeading.test(quote)) excludedSection = true;
      if (currentHeading.test(quote)) excludedSection = false;
      if (excludedSection || !quote || quote.length > 600 || uncertain.test(quote)) continue;
      const lower = quote.toLowerCase();
      for (const first of new Set(words(quote))) {
        for (const { fee, phrase } of byFirst.get(first) ?? []) {
          if (
            matches.has(fee.code) ||
            used.has(fee.code) ||
            excluded.has(fee.code) ||
            fee.excludes.some((c) => used.has(c)) ||
            (fee.review?.withAny.length && !fee.review.withAny.some((c) => selected.includes(c)))
          )
            continue;
          if (!containsPhrase(lower, phrase)) continue;
          matches.set(fee.code, {
            code: fee.code,
            quote,
            description: fee.description,
            requirements: fee.requirements,
            unitCents: fee.unitCents ?? null,
          });
          if (matches.size >= 20) return [...matches.values()];
        }
      }
    }
    return [...matches.values()];
  };
}

// The model can only narrow the list. No generated text, rates, or codes
// are ever copied into the UI or used to construct a claim.
export function supportedFees(raw: unknown, matches: Match[]) {
  const selection = z
    .object({
      supported: z
        .array(
          z
            .int()
            .min(0)
            .max(matches.length - 1),
        )
        .max(20),
    })
    .strict()
    .safeParse(raw);
  if (!selection.success) return null;
  return matches.filter((_, i) => selection.data.supported.includes(i));
}
export function evidencePrompt(matches: Match[]) {
  return matches.map(({ description, quote, requirements }, index) => ({
    index,
    description,
    quote,
    requirements,
  }));
}
