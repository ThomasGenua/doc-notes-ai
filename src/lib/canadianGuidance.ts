import { parseCalendarDate } from './calendarDate';
import { guidanceTopics, type GuidanceFinding, type GuidanceRelease, type GuidanceTopic } from './canadianGuidanceCatalog';
import { ontarioPathways } from './ontarioBedside';

export const MAX_GUIDANCE_QUESTION = 200;
export const GUIDANCE_LICENCE_URL = 'https://creativecommons.org/licenses/by/4.0/';

// Presentation-only differences. Never strip exclusions, numbers, inequality
// signs or arbitrary words: matching part of a question can reverse its meaning.
function questionKey(text: string) {
  return text.trim().toLowerCase().replace(/[–‑]/g, '-').replace(/\s+/g, ' ').replace(/\?$/, '').trim();
}

export async function guidanceDigest(topic: GuidanceTopic): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(topic));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function day(value: string): boolean {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && !!parseCalendarDate(value);
}

export type GuidanceReference = Pick<GuidanceFinding, 'title' | 'authors' | 'jurisdiction' | 'url' | 'published' | 'updated'>;
export type GuidanceResult =
  | { kind: 'program'; pathway: (typeof ontarioPathways)[number] }
  | { kind: 'unanswered' }
  | { kind: 'unavailable' }
  | { kind: 'withheld'; references: GuidanceReference[] }
  | { kind: 'preview'; topic: GuidanceTopic }
  | { kind: 'reviewed'; topic: GuidanceTopic; release: GuidanceRelease };

export function referencesOnly(topic: GuidanceTopic): GuidanceResult {
  return {kind:'withheld',references:topic.findings.map(({title,authors,jurisdiction,url,published,updated}) =>
    ({title,authors,jurisdiction,url,published,updated}))};
}

export async function lookupGuidance(question: string, today: string, options: {
  preview?: boolean; topics?: readonly GuidanceTopic[]; releases?: readonly GuidanceRelease[];
} = {}): Promise<GuidanceResult> {
  if (!day(today) || !question.trim() || question.length > MAX_GUIDANCE_QUESTION) return {kind: 'unanswered'};
  const key = questionKey(question);
  const matches = (options.topics ?? guidanceTopics).filter(topic =>
    [topic.question, ...topic.aliases].some(q => questionKey(q) === key));
  // A collision, even with a withdrawn item, must not select another population.
  const pathway = ontarioPathways.find(p => questionKey(p.question) === key);
  if (pathway && matches.length === 0) return {kind: 'program', pathway};
  if (matches.length !== 1 || pathway) return {kind: 'unanswered'};
  const [topic] = matches;
  if (topic.withdrawn || !topic.findings.length || topic.findings.some(f =>
    !f.summary.trim() || !f.passage.trim() || !f.locator.trim() || !f.authors.trim() || !f.title.trim() ||
    f.licence !== 'CC BY 4.0' || !/^https:\/\/doi\.org\/10\.\d{4,9}\/[a-z0-9._-]+$/i.test(f.url) ||
    !day(f.published) || f.published > today ||
    (f.updated !== null && (!day(f.updated) || f.updated < f.published || f.updated > today))
  )) return {kind: 'unanswered'};
  const sourceUrls = new Set(topic.findings.map(f => f.url));
  const card=topic.patientCard;
  if(card&&(!sourceUrls.has(card.sourceUrl)||!topic.editorialScope||!topic.uncertainty?.trim()||card.options.length!==2||
    [card.title,...card.options,card.upside,card.downside,card.unknown,card.ask].some(s=>!s.trim())))return {kind:'unanswered'};
  const comparison = topic.differences;
  if (sourceUrls.size !== topic.findings.length || (comparison && (
    !comparison.note.trim() || new Set(comparison.sourceUrls).size < 2 ||
    comparison.sourceUrls.some(url => !sourceUrls.has(url))
  ))) return {kind: 'unanswered'};

  const reviews = (options.releases ?? []).filter(r => r.topicId === topic.id);
  if (reviews.length === 1) {
    const [r] = reviews;
    if (r.reviewRecord.trim() && day(r.reviewedOn) && day(r.expiresOn) &&
        topic.findings.every(f => (f.updated ?? f.published) <= r.reviewedOn) &&
        r.reviewedOn <= today && today < r.expiresOn && /^[a-f0-9]{64}$/.test(r.sha256)) {
      try {
        if (await guidanceDigest(topic) === r.sha256) return {kind: 'reviewed', topic, release: r};
      } catch {
        // No secure-context crypto, no clinical answer.
      }
    }
  }
  if (options.preview) return {kind: 'preview', topic};
  return referencesOnly(topic);
}
