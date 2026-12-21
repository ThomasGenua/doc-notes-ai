import { usable, type LiteratureSource } from './literatureReview';

type Direction = 'higher' | 'lower' | 'unclear' | 'for' | 'against';
export type Guidance = { jurisdiction: string; title: string; date: string; quote: string };
type Signal = {
  key: string;
  title: string;
  pmid?: string;
  jurisdiction?: string;
  date: string;
  quote: string;
  direction: Direction;
};

// These are English wording cues, not estimates of benefit or evidence grades.
// Non-significance is never treated as evidence of equivalence.
function directionOf(clause: string): Direction | undefined {
  if (
    /\b(?:cannot|can't|can’t|unable to|insufficient (?:data|evidence) to|not recommend(?:ed)? against|neither for nor against)\b/i.test(
      clause,
    )
  )
    return;
  if (
    /\b(?:recommend(?:s|ed)? against|(?:not|never) recommended|do not recommend|should not)\b/i.test(clause)
  )
    return 'against';
  if (
    /\b(?:not|no|neither|insufficient|inconclusive|uncertain|unclear|failed to|without|didn’t|didn't)\b/i.test(
      clause,
    )
  ) {
    return /\b(?:differ\w*|chang\w*|increas\w*|reduc\w*|effect\w*|evidence|significant\w*|benefit\w*|associat\w*)\b/i.test(
      clause,
    )
      ? 'unclear'
      : undefined;
  }
  if (/\brecommend(?:s|ed)?\b/i.test(clause)) return 'for';
  const higher = /\b(higher|increas(?:e|ed|es)|greater|rose|more frequent)\b/i.test(clause);
  const lower = /\b(lower|reduc(?:e|ed|es|tion)|decreas(?:e|ed|es)|fewer|less frequent|fell)\b/i.test(clause);
  if (higher !== lower) return higher ? 'higher' : 'lower';
}

export function evidenceDifferences(sources: LiteratureSource[], guidance: Guidance[], topic: string) {
  const term = topic.toLowerCase().trim();
  if (term.length < 3 || term.length > 80) return [];
  const words = new RegExp(
    '(?<![\\p{L}\\d])' + term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\d])',
    'iu',
  );
  const signals: Signal[] = [];
  function scan(text: string, base: Omit<Signal, 'quote' | 'direction'>) {
    const seen = new Set<Direction>();
    for (const paragraph of text.split(/\n+|(?<=[.!?])\s+/)) {
      const quote = paragraph.trim();
      if (quote.length > 700 || !words.test(quote)) continue;
      const cues = quote
        .split(/;|\b(?:but|whereas|however)\b/i)
        .filter((part) => words.test(part))
        .map(directionOf)
        .filter(Boolean);
      const direction = cues[0];
      if (!direction || cues.some((c) => c !== direction) || seen.has(direction)) continue;
      signals.push({ ...base, quote, direction });
      seen.add(direction);
    }
  }
  for (const s of sources.filter(usable)) {
    scan(s.abstract, { key: s.pmid, pmid: s.pmid, title: s.title, date: s.date });
  }
  for (const g of guidance) {
    if (!g.jurisdiction.trim() || !g.title.trim() || !g.date || !g.quote.trim()) continue;
    scan(g.quote, {
      key: JSON.stringify([g.jurisdiction.trim(), g.title.trim(), g.date]).toLowerCase(),
      title: g.title,
      jurisdiction: g.jurisdiction,
      date: g.date,
    });
  }
  return signals.filter((a) =>
    signals.some(
      (b) =>
        a.key !== b.key &&
        a.direction !== b.direction &&
        ['for', 'against'].includes(a.direction) === ['for', 'against'].includes(b.direction),
    ),
  );
}
