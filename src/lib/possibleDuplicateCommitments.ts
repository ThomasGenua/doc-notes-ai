/** Advisory only. Never merge, suppress, close or change a selection. */
interface Candidate { title: string; source_quote?: string | null }
function words(title: string): Set<string> {
  return new Set(title.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.map(word =>
    /^(refer|referral|referred)$/.test(word) ? 'referral' : word,
  ).filter(word => !['to', 'the', 'a', 'an', 'for', 'de', 'la', 'le', 'el', 'il'].includes(word)) ?? []);
}
export function possibleDuplicateCommitments(candidate: Candidate, existing: readonly Candidate[]): Candidate[] {
  const tokens = words(candidate.title);
  if (!tokens.size) return [];
  return existing.filter(other => {
    const theirs = words(other.title);
    const union = new Set([...tokens, ...theirs]);
    const intersection = [...tokens].filter(word => theirs.has(word)).length;
    const quote = candidate.source_quote?.trim().toLowerCase() ?? '';
    const otherQuote = other.source_quote?.trim().toLowerCase() ?? '';
    return intersection / union.size >= 0.75 || (quote.length >= 20 && otherQuote.length >= 20 &&
      (quote.includes(otherQuote) || otherQuote.includes(quote)));
  });
}
