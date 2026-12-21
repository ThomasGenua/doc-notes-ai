/**
 * Literal review aids. A matching number elsewhere in a note is not evidence
 * for a different unit or medicine. Never convert units or resolve a conflict.
 */
const clinicalNumber =
  /(?<![\p{L}\d.])[-−+]?(?:\d+(?:[.,]\d+)?|\.\d+)(?:[ \t]*\/[ \t]*\d+(?:[.,]\d+)?)?(?:[ \t]*(?:mmol\/L|[µμu]mol\/L|mg\/dL|mg\/mL|g\/dL|g\/L|U\/L|mg|mcg|[µμu]g|g|mL|L|IU|units?|mmHg|bpm|%|°C|C|days?|weeks?|wks?|months?|mos?|years?|yrs?|hours?|hrs?|min|cm|kg|lb|in)(?:\/(?:kg|day|hr|min|h))?)?(?![\p{L}\d])/giu;
const dose = /\d(?:mg|mcg|[µμu]g|g|ml|iu|units?)(?:\/(?:kg|day|hr|min|h|ml))?$/i;
type Mention = { display: string; key: string; anchor: string; excerpt: string };

function mentions(text: string): Mention[] {
  const result: Mention[] = [];
  for (const m of text.matchAll(clinicalNumber)) {
    const display = m[0];
    const key = display
      .toLowerCase()
      .replace(/\s+/g, '')
      .replace(/([µμu])g/g, 'mcg');
    const prefix = text.slice(Math.max(0, m.index - 70), m.index);
    if (
      /^(?:19|20)\d{2}$/.test(key) ||
      (/^\d{1,2}$/.test(key) &&
        /(?:^|\n)[ \t]*$/.test(prefix) &&
        /^[.)]\s/.test(text.slice(m.index + display.length, m.index + display.length + 2)))
    )
      continue;
    const name = dose.test(key) ? /([\p{L}][\p{L}\d-]*)[: \t]*$/u.exec(prefix)?.[1] : '';
    const anchor = name?.toLowerCase() ?? '';
    result.push({ display, key, anchor, excerpt: name ? name + ' ' + display : display });
  }
  return result;
}

export interface RevisionNumberCheck {
  dropped: string[];
  addedUnverified: string[];
}

// Consume each source occurrence once. Match named doses first so reordering
// complete lines is safe, while swapping the same two doses still surfaces.
function unmatched(targets: Mention[], sources: Mention[]) {
  const counts = new Map<string, number>();
  const id = (m: Mention) => m.anchor + '|' + m.key;
  for (const m of sources) counts.set(id(m), (counts.get(id(m)) ?? 0) + 1);
  return targets.filter((m) => {
    const n = counts.get(id(m)) ?? 0;
    if (n) counts.set(id(m), n - 1);
    return !n;
  });
}

export function compareRevisionNumbers(
  before: string,
  after: string,
  transcript?: string | null,
): RevisionNumberCheck {
  const prior = mentions(before),
    next = mentions(after);
  // A baseline occurrence cannot also verify an additional copy in the revision.
  const added = unmatched(next, prior);
  const newSupport = unmatched(mentions(transcript ?? ''), prior);
  return {
    dropped: unmatched(prior, next).map((m) => m.display),
    addedUnverified: unmatched(added, newSupport).map((m) => m.display),
  };
}

export type ReviewSignal = { kind: 'dose' | 'negation' | 'side' | 'conflict'; from: string; to: string };

// Short excerpts only. These matches identify text to inspect, never clinical
// conclusions. An apparent contradiction may refer to different time points.
function findings(text: string) {
  const records = new Map<string, { flag: string; text: string }>();
  const conflicts: ReviewSignal[] = [];
  for (const part of text.split(/[.!?;\n,]+|\s+(?:but|however)\s+/i)) {
    const raw = part.trim().replace(/^[^:]{1,36}:\s*/, '');
    if (!raw || raw.length > 250) continue;
    const negative = /\b(?:no(?: evidence of)?|denies|denied|without|negative for|not)\b\s+/i;
    const side = /\b(left|right)\b/i.exec(raw)?.[1]?.toLowerCase() ?? '';
    const label = raw
      .toLowerCase()
      .replace(negative, '')
      .replace(/\b(left|right)\b/g, '')
      .replace(/\b(?:reports?|has|is|present|positive for|patient|the|a|an)\b/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (label.length < 3 || !/\p{L}/u.test(label)) continue;
    const flag = (negative.test(raw) ? '-' : '+') + side;
    const prior = records.get(label);
    if (prior && prior.flag[0] !== flag[0] && prior.flag.slice(1) === side) {
      conflicts.push({ kind: 'conflict', from: prior.text, to: raw });
    }
    records.set(label, { flag, text: raw });
  }
  return { records, conflicts };
}

export function revisionSignals(before: string, after: string): ReviewSignal[] {
  const previous = findings(before),
    current = findings(after);
  const signals = [...current.conflicts];
  for (const [label, value] of current.records) {
    const prior = previous.records.get(label);
    if (prior && prior.flag !== value.flag)
      signals.push({
        kind: prior.flag[0] !== value.flag[0] ? 'negation' : 'side',
        from: prior.text,
        to: value.text,
      });
  }
  const a = mentions(before),
    b = mentions(after);
  const moved = new Map<string, Mention[]>();
  for (const m of unmatched(a, b)) {
    if (!dose.test(m.key)) continue;
    if (!moved.has(m.key)) moved.set(m.key, []);
    moved.get(m.key)!.push(m);
  }
  for (const m of unmatched(b, a)) {
    const prior = moved.get(m.key)?.pop();
    if (prior) signals.push({ kind: 'dose', from: prior.excerpt, to: m.excerpt });
  }
  return signals;
}

// A discrepancy can already be present in the first draft. Compare exact
// labels with the transcript separately from the clinician's edit history.
// Repeated labels with differing values may describe a correction or a
// titration, so do not select one of the recorded values as authoritative.
function transcriptSignals(transcript: string, note: string): ReviewSignal[] {
  const signals = revisionSignals(transcript, note).filter((s) => s.kind === 'negation' || s.kind === 'side');
  const anchors = new Map<string, Mention | null>();
  for (const m of mentions(transcript)) {
    if (!m.anchor || /^(?:take|of|at|is|dose|to|from|daily|and|was|now|by)$/.test(m.anchor)) continue;
    if (!anchors.has(m.anchor)) anchors.set(m.anchor, m);
    else if (anchors.get(m.anchor)?.key !== m.key) anchors.set(m.anchor, null);
  }
  for (const m of mentions(note)) {
    const recorded = anchors.get(m.anchor);
    if (recorded && recorded.key !== m.key) {
      signals.push({ kind: 'dose', from: recorded.excerpt, to: m.excerpt });
    }
  }
  return signals;
}

export function checkChanges(before: string, after: string, transcript?: string | null) {
  const numbers = compareRevisionNumbers(before, after, transcript);
  const signals = revisionSignals(before, after);
  const source = transcript?.trim() ? transcriptSignals(transcript, after) : [];
  if (!numbers.dropped.length && !numbers.addedUnverified.length && !signals.length && !source.length)
    return null;
  return { ...numbers, signals, source };
}
